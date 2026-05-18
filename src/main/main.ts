import { access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import type { ChatChunk, ChatRequest, LocalSession, ProjectInfo, ProviderId, RuntimeStatus, SessionTranscript } from "../shared/agent.js";
import { getAgentAdapter } from "./agents/index.js";
import { addProjectPath, listProjects } from "./project-store.js";
import { loadSessionTranscript, scanLocalSessions } from "./session-scanner.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

let mainWindow: BrowserWindow | undefined;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 960,
    minHeight: 680,
    title: "CodingX",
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

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("agent:chat", async (event, request: ChatRequest) => {
  const adapter = getAgentAdapter(request.provider);
  const emit = (chunk: ChatChunk) => event.sender.send("agent:chunk", chunk);
  return adapter.run(request, emit);
});

ipcMain.handle("agent:runtime-status", async (): Promise<RuntimeStatus> => {
  const [claude, codex] = await Promise.all([hasNodePackage("@anthropic-ai/claude-agent-sdk"), hasNodePackage("@openai/codex")]);
  return { claude, codex, cwd: process.cwd() };
});

ipcMain.handle("sessions:scan-local", async (_event, options?: { limit?: number }): Promise<LocalSession[]> => {
  return scanLocalSessions(options?.limit ?? 50);
});

ipcMain.handle("sessions:load-transcript", async (_event, sessionId: string, provider: ProviderId): Promise<SessionTranscript | null> => {
  return loadSessionTranscript(sessionId, provider);
});

ipcMain.handle("projects:list", async (): Promise<ProjectInfo[]> => {
  return listProjects(process.cwd());
});

ipcMain.handle("projects:add-directory", async (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => {
  const window = mainWindow;
  const result = window
    ? await dialog.showOpenDialog(window, { properties: ["openDirectory", "createDirectory"] })
    : await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });

  if (result.canceled || !result.filePaths[0]) {
    return { projects: await listProjects(process.cwd()), selectedPath: null };
  }

  const selectedPath = result.filePaths[0];
  return { projects: await addProjectPath(selectedPath, process.cwd()), selectedPath };
});

async function hasNodePackage(packageName: string): Promise<boolean> {
  try {
    const packageJsonPath = join(process.cwd(), "node_modules", packageName, "package.json");
    await access(packageJsonPath);
    return true;
  } catch {
    return false;
  }
}
