import { randomUUID } from "node:crypto";
import { access, mkdir, stat, writeFile } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { execFile } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import type { AgentSettings, BranchInfo, ChatAttachment, ChatAttachmentSource, ChatChunk, ChatRequest, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, ProjectInfo, ProviderId, RuntimeStatus, SessionStatePatch, SessionTranscript } from "../shared/agent.js";
import { getAgentAdapter } from "./agents/index.js";
import { addProjectPath, listProjects } from "./project-store.js";
import { findLocalSessionFile, loadSessionTranscript, scanLocalSessions } from "./session-scanner.js";
import { updateSessionState } from "./session-state-store.js";
import { providerEnvFromSettings, providerLaunchProfileFromSettings, readAgentSettings, writeAgentSettings } from "./settings-store.js";
import { resolveAgentWorkdir } from "./worktree.js";
import { startAutomationServer } from "./automation-server.js";
import { initPerfStore } from "./perf-store.js";
import type { PerfDumpOptions, PerfEvent } from "../shared/perf.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);

let mainWindow: BrowserWindow | undefined;
let ipcHandlersRegistered = false;
const developmentInstanceId = configureDevelopmentInstance();
const perfStore = initPerfStore({
  instance: developmentInstanceId,
  // Default on in dev unless CODINGX_PERF=0; never on for packaged builds.
  enabled: !app.isPackaged && Boolean(developmentInstanceId) && process.env.CODINGX_PERF !== "0"
});

// ---------------------------------------------------------------------------
// TTL cache for expensive IPC handlers
// ---------------------------------------------------------------------------

interface TtlCache<T> {
  get(): T | undefined;
  set(value: T): void;
  invalidate(): void;
}

function createTtlCache<T>(ttlMs: number): TtlCache<T> {
  let cached: { value: T; expiry: number } | null = null;
  return {
    get() {
      if (cached && cached.expiry > Date.now()) return cached.value;
      cached = null;
      return undefined;
    },
    set(value: T) {
      cached = { value, expiry: Date.now() + ttlMs };
    },
    invalidate() {
      cached = null;
    }
  };
}

const projectsCache = createTtlCache<ProjectInfo[]>(10_000);
const settingsCache = createTtlCache<AgentSettings>(10_000);
const runtimeStatusCache = createTtlCache<RuntimeStatus>(5_000);
const sessionsCache = createTtlCache<LocalSession[]>(2_000);

function watchFileForInvalidation(filePath: string, cache: TtlCache<unknown>): void {
  try {
    watch(filePath, () => cache.invalidate());
  } catch {
    // File may not exist yet; that's fine.
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 960,
    minHeight: 680,
    title: developmentInstanceId ? `CodingX (${developmentInstanceId})` : "CodingX",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: "sidebar",
    visualEffectState: "active",
    backgroundColor: "#f5f5f7",
    webPreferences: {
      preload: join(__dirname, "../preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, "../../dist/renderer/index.html"));
  }
}

function configureDevelopmentInstance(): string | null {
  const instanceId = process.env.CODINGX_DEV_INSTANCE_ID;
  if (app.isPackaged || !instanceId) return null;

  const safeInstanceId = instanceId.replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 64) || "dev";
  app.setName("CodingX Dev");
  app.setPath("userData", join(tmpdir(), "codingx-dev", safeInstanceId));
  return safeInstanceId;
}

app.whenReady().then(async () => {
  registerIpcHandlers();

  watchFileForInvalidation(join(homedir(), ".codingx", "projects.json"), projectsCache);
  watchFileForInvalidation(join(homedir(), ".codingx", "agent-settings.json"), settingsCache);

  createWindow();

  if (process.env.CODINGX_AUTOMATION === "1" && mainWindow) {
    try {
      await startAutomationServer(mainWindow, {
        port: parseAutomationPort(process.env.CODINGX_AUTOMATION_PORT || "47321"),
        autoPort: process.env.CODINGX_AUTOMATION_PORT_AUTO === "1",
        cwd: process.cwd(),
        instanceId: developmentInstanceId,
        rendererUrl: process.env.VITE_DEV_SERVER_URL || null
      });
    } catch {
      console.error("[automation] startup failed; quitting to avoid controlling a stale instance");
      app.quit();
      return;
    }
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

function parseAutomationPort(value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) {
    throw new Error(`Invalid CODINGX_AUTOMATION_PORT: ${value}`);
  }
  return port;
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

function registerIpcHandlers(): void {
  if (ipcHandlersRegistered) return;
  ipcHandlersRegistered = true;

  const handle = <Args extends unknown[], Result>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result> | Result
  ): void => {
    const wrapped = perfStore.wrapHandler(channel, listener as unknown as (...args: unknown[]) => unknown);
    ipcMain.handle(channel, wrapped as unknown as Parameters<typeof ipcMain.handle>[1]);
  };

  ipcMain.handle("perf:record", async (_event, events: PerfEvent[]) => {
    await perfStore.append(Array.isArray(events) ? events : []);
    return { ok: true };
  });

  ipcMain.handle("perf:dump", async (_event, options: PerfDumpOptions | undefined) => {
    return perfStore.dump(options || {});
  });

  ipcMain.handle("perf:summary", async () => {
    return perfStore.summary();
  });

  handle("agent:chat", async (event, request: ChatRequest) => {
    const adapter = await getAgentAdapter(request.provider);
    const settings = await readAgentSettings();
    const launchProfile = providerLaunchProfileFromSettings(settings, request.provider, request.launchProfileId);
    const providerEnv = providerEnvFromSettings(settings, request.provider, request.launchProfileId);
    const runnableRequest = await resolveAgentWorkdir(request);
    const emit = (chunk: ChatChunk) => event.sender.send("agent:chunk", chunk);
    return adapter.run({ ...runnableRequest, env: providerEnv, launchProfile }, emit);
  });

  handle("agent:runtime-status", async (): Promise<RuntimeStatus> => {
    const cached = runtimeStatusCache.get();
    if (cached) return cached;
    const [claude, codex] = await Promise.all([hasNodePackage("@anthropic-ai/claude-agent-sdk"), hasNodePackage("@openai/codex")]);
    const result: RuntimeStatus = { claude, codex, cwd: process.cwd() };
    runtimeStatusCache.set(result);
    return result;
  });

  handle("sessions:scan-local", async (_event, options?: { limit?: number }): Promise<LocalSession[]> => {
    const cached = sessionsCache.get();
    if (cached) return cached;
    const result = scanLocalSessions(options?.limit ?? 50);
    sessionsCache.set(result);
    return result;
  });

  handle("sessions:load-transcript", async (_event, sessionId: string, provider: ProviderId, sourcePath?: string): Promise<SessionTranscript | null> => {
    return loadSessionTranscript(sessionId, provider, sourcePath);
  });

  handle("sessions:update-state", async (_event, sessionId: string, provider: ProviderId, patch: SessionStatePatch): Promise<LocalSession[]> => {
    updateSessionState(provider, sessionId, patch);
    sessionsCache.invalidate();
    return scanLocalSessions(50);
  });

  handle("sessions:open-in-finder", async (_event, sessionId: string, provider: ProviderId, cwd?: string): Promise<boolean> => {
    const filePath = findLocalSessionFile(sessionId, provider);
    if (filePath) {
      shell.showItemInFolder(filePath);
      return true;
    }

    if (cwd) {
      await shell.openPath(cwd);
      return true;
    }

    return false;
  });

  handle("paths:open", async (_event, request: OpenPathRequest): Promise<boolean> => {
    return openPathWithTarget(request);
  });

  handle("projects:list", async (): Promise<ProjectInfo[]> => {
    const cached = projectsCache.get();
    if (cached) return cached;
    const result = await listProjects(process.cwd());
    projectsCache.set(result);
    return result;
  });

  handle("projects:add-directory", async (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => {
    const window = mainWindow;
    const result = window
      ? await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] })
      : await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });

    if (result.canceled || !result.filePaths[0]) {
      return { projects: await listProjects(process.cwd()), selectedPath: null };
    }

    const selectedPath = result.filePaths[0];
    projectsCache.invalidate();
    return { projects: await addProjectPath(selectedPath, process.cwd()), selectedPath };
  });

  handle("branches:list", async (_event, cwd: string): Promise<BranchInfo[]> => {
    return listGitBranches(cwd);
  });

  handle("branches:checkout", async (_event, cwd: string, branch: string): Promise<BranchInfo[]> => {
    await checkoutGitBranch(cwd, branch);
    return listGitBranches(cwd);
  });

  handle("branches:create", async (_event, cwd: string, branch: string): Promise<BranchInfo[]> => {
    await createGitBranch(cwd, branch);
    return listGitBranches(cwd);
  });

  handle("attachments:select", async (): Promise<ChatAttachment[]> => {
    const window = mainWindow;
    const result = window
      ? await dialog.showOpenDialog(window, { properties: ["openFile", "multiSelections"] })
      : await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });

    if (result.canceled) return [];
    return Promise.all(result.filePaths.map((filePath) => attachmentFromPath(filePath, "dialog")));
  });

  handle("attachments:save-clipboard", async (_event, payloads: ClipboardAttachmentPayload[]): Promise<ChatAttachment[]> => {
    const tempDir = join(app.getPath("temp"), "codingx-attachments");
    await mkdir(tempDir, { recursive: true });

    return Promise.all(
      payloads.map(async (payload) => {
        const fileName = sanitizeAttachmentName(payload.name || defaultAttachmentName(payload.mediaType));
        const filePath = join(tempDir, `${Date.now()}-${randomUUID()}-${fileName}`);
        await writeFile(filePath, Buffer.from(payload.dataBase64, "base64"));
        return attachmentFromPath(filePath, "clipboard", payload.mediaType);
      })
    );
  });

  handle("settings:get", async (): Promise<AgentSettings> => {
    const cached = settingsCache.get();
    if (cached) return cached;
    const result = await readAgentSettings();
    settingsCache.set(result);
    return result;
  });

  handle("settings:update", async (_event, settings: AgentSettings): Promise<AgentSettings> => {
    settingsCache.invalidate();
    return writeAgentSettings(settings);
  });
}

async function attachmentFromPath(filePath: string, source: ChatAttachmentSource, mediaTypeOverride?: string): Promise<ChatAttachment> {
  const fileStat = await stat(filePath);
  const mediaType = mediaTypeOverride || mediaTypeForPath(filePath);
  return {
    id: randomUUID(),
    name: basename(filePath),
    path: filePath,
    kind: isImageMediaType(mediaType) ? "image" : "file",
    mediaType,
    size: fileStat.size,
    source
  };
}

function sanitizeAttachmentName(name: string): string {
  const trimmed = name.trim().replace(/[\\/:*?"<>|]/g, "-");
  return trimmed || "attachment.bin";
}

function defaultAttachmentName(mediaType?: string): string {
  if (mediaType === "image/png") return "pasted-image.png";
  if (mediaType === "image/jpeg") return "pasted-image.jpg";
  if (mediaType === "image/gif") return "pasted-image.gif";
  if (mediaType === "image/webp") return "pasted-image.webp";
  return "pasted-file.bin";
}

function isImageMediaType(mediaType?: string): boolean {
  return Boolean(mediaType?.startsWith("image/"));
}

function mediaTypeForPath(filePath: string): string | undefined {
  switch (extname(filePath).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".webp":
      return "image/webp";
    case ".svg":
      return "image/svg+xml";
    case ".pdf":
      return "application/pdf";
    case ".txt":
    case ".md":
      return "text/plain";
    default:
      return undefined;
  }
}

async function hasNodePackage(packageName: string): Promise<boolean> {
  try {
    const packageJsonPath = join(process.cwd(), "node_modules", packageName, "package.json");
    await access(packageJsonPath);
    return true;
  } catch {
    return false;
  }
}

async function openPathWithTarget(request: OpenPathRequest): Promise<boolean> {
  const targetPath = resolveOpenPath(request.path, request.cwd);

  if (request.appId === "finder") {
    if (await isDirectory(targetPath)) {
      return (await shell.openPath(targetPath)) === "";
    }
    shell.showItemInFolder(targetPath);
    return true;
  }

  if (request.appId === "vscode" && request.line) {
    await shell.openExternal(vscodeFileUri(targetPath, request.line, request.column));
    return true;
  }

  if (request.appId === "xcode" && request.line && !(await isDirectory(targetPath))) {
    try {
      await execFileAsync("xed", ["-l", String(request.line), targetPath], { timeout: 5000 });
      return true;
    } catch {
      // Fall through to the app-based opener when xed is unavailable.
    }
  }

  const appName = openTargetApplicationName(request.appId);
  if (!appName) return false;
  await execFileAsync("open", ["-a", appName, targetPath], { timeout: 5000 });
  return true;
}

function resolveOpenPath(targetPath: string, cwd?: string): string {
  if (isAbsolute(targetPath)) return targetPath;
  return resolve(cwd || process.cwd(), targetPath);
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    return (await stat(targetPath)).isDirectory();
  } catch {
    return false;
  }
}

function vscodeFileUri(targetPath: string, line: number, column?: number): string {
  const encodedPath = targetPath.split("/").map(encodeURIComponent).join("/");
  const location = `${Math.max(1, Math.floor(line))}${column ? `:${Math.max(1, Math.floor(column))}` : ""}`;
  return `vscode://file${encodedPath}:${location}`;
}

function openTargetApplicationName(appId: OpenPathRequest["appId"]): string | null {
  switch (appId) {
    case "vscode":
      return "Visual Studio Code";
    case "sublime":
      return "Sublime Text";
    case "zed":
      return "Zed";
    case "terminal":
      return "Terminal";
    case "iterm2":
      return "iTerm";
    case "ghostty":
      return "Ghostty";
    case "xcode":
      return "Xcode";
    case "goland":
      return "GoLand";
    case "rustrover":
      return "RustRover";
    case "finder":
      return null;
  }
}

async function listGitBranches(cwd: string): Promise<BranchInfo[]> {
  try {
    const [{ stdout: localOutput }, { stdout: remoteOutput }, { stdout: currentOutput }, { stdout: statusOutput }] = await Promise.all([
      execFileAsync("git", ["branch", "--format=%(refname:short)"], { cwd, timeout: 5000 }),
      execFileAsync("git", ["branch", "-r", "--format=%(refname:short)"], { cwd, timeout: 5000 }),
      execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, timeout: 5000 }),
      execFileAsync("git", ["status", "--porcelain"], { cwd, timeout: 5000 })
    ]);
    const currentBranch = String(currentOutput).trim();
    const hasWorkingChanges = String(statusOutput).trim().length > 0;
    const localBranches = prioritizeCurrentBranch(parseGitBranchLines(String(localOutput)), currentBranch);
    const remoteBranches = parseGitBranchLines(String(remoteOutput))
      .filter((branch) => branch.includes("/") && !branch.includes(" -> ") && !branch.endsWith("/HEAD"))
      .sort((left, right) => left.localeCompare(right));
    const branches: BranchInfo[] = [];

    if (hasWorkingChanges && currentBranch && currentBranch !== "HEAD") {
      branches.push({ name: currentBranch, ref: currentBranch, current: true, mode: "working", dirty: true });
    }

    branches.push(
      ...localBranches.map((branch) => ({
        name: branch,
        ref: branch,
        current: branch === currentBranch,
        mode: "clean" as const
      }))
    );

    branches.push(
      ...remoteBranches.map((branch) => ({
        name: branch.replace(/^origin\//, ""),
        ref: branch,
        current: false,
        remote: true,
        mode: "clean" as const
      }))
    );

    const seen = new Set<string>();
    return branches.filter((branch) => {
      const key = `${branch.mode || "clean"}:${branch.ref || branch.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  } catch {
    return [];
  }
}

function parseGitBranchLines(output: string): string[] {
  return output
    .split("\n")
    .map((branch) => branch.trim())
    .filter((branch) => branch.length > 0 && branch !== "(no branch)");
}

function prioritizeCurrentBranch(branches: string[], currentBranch: string): string[] {
  return [...branches].sort((left, right) => {
    if (left === currentBranch) return -1;
    if (right === currentBranch) return 1;
    return left.localeCompare(right);
  });
}

async function checkoutGitBranch(cwd: string, branch: string): Promise<void> {
  const cleanBranch = branch.trim();
  if (!cleanBranch) throw new Error("Branch name is required.");
  await execFileAsync("git", ["checkout", cleanBranch], { cwd, timeout: 10000 });
}

async function createGitBranch(cwd: string, branch: string): Promise<void> {
  const cleanBranch = branch.trim();
  if (!cleanBranch) throw new Error("Branch name is required.");
  await execFileAsync("git", ["checkout", "-b", cleanBranch], { cwd, timeout: 10000 });
}
