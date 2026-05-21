import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AgentSettings, BranchInfo, ChatAttachment, ChatChunk, ChatRequest, ChatResult, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, ProjectInfo, ProviderId, RuntimeStatus, SessionStatePatch, SessionTranscript } from "./shared/agent.js";
import type { PerfDumpOptions, PerfEvent, PerfStoredEvent, PerfSummary } from "./shared/perf.js";

const PERF_FLUSH_MS = 1000;
const PERF_MAX_BUFFER = 500;
const perfBuffer: PerfEvent[] = [];
let perfFlushTimer: ReturnType<typeof setTimeout> | null = null;

function pushPerfEvents(events: PerfEvent[]): void {
  if (events.length === 0) return;
  for (const event of events) {
    perfBuffer.push(event);
    if (perfBuffer.length > PERF_MAX_BUFFER) perfBuffer.shift();
  }
  if (perfFlushTimer === null) {
    perfFlushTimer = setTimeout(flushPerf, PERF_FLUSH_MS);
  }
}

async function flushPerf(): Promise<void> {
  perfFlushTimer = null;
  if (perfBuffer.length === 0) return;
  const batch = perfBuffer.splice(0, perfBuffer.length);
  try {
    await ipcRenderer.invoke("perf:record", batch);
  } catch {
    // Best-effort; if main is gone we just drop these events.
  }
}

async function invokeTimed<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  // perf:* channels skip wrapping to avoid recursive timing of the perf path itself.
  if (channel.startsWith("perf:")) {
    return ipcRenderer.invoke(channel, ...args) as Promise<T>;
  }
  const start = performance.now();
  try {
    const result = await ipcRenderer.invoke(channel, ...args);
    pushPerfEvents([
      {
        kind: "ipc",
        t: Date.now(),
        channel,
        side: "renderer",
        duration: Math.round((performance.now() - start) * 100) / 100,
        ok: true
      }
    ]);
    return result as T;
  } catch (error) {
    pushPerfEvents([
      {
        kind: "ipc",
        t: Date.now(),
        channel,
        side: "renderer",
        duration: Math.round((performance.now() - start) * 100) / 100,
        ok: false,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 240)
      }
    ]);
    throw error;
  }
}

contextBridge.exposeInMainWorld("codingx", {
  chat: (request: ChatRequest): Promise<ChatResult> => invokeTimed("agent:chat", request),
  runtimeStatus: (): Promise<RuntimeStatus> => invokeTimed("agent:runtime-status"),
  listProjects: (): Promise<ProjectInfo[]> => invokeTimed("projects:list"),
  addProjectDirectory: (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => invokeTimed("projects:add-directory"),
  listBranches: (cwd: string): Promise<BranchInfo[]> => invokeTimed("branches:list", cwd),
  checkoutBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => invokeTimed("branches:checkout", cwd, branch),
  createBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => invokeTimed("branches:create", cwd, branch),
  selectAttachments: (): Promise<ChatAttachment[]> => invokeTimed("attachments:select"),
  saveClipboardAttachments: (payloads: ClipboardAttachmentPayload[]): Promise<ChatAttachment[]> => invokeTimed("attachments:save-clipboard", payloads),
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  getSettings: (): Promise<AgentSettings> => invokeTimed("settings:get"),
  updateSettings: (settings: AgentSettings): Promise<AgentSettings> => invokeTimed("settings:update", settings),
  scanLocalSessions: (options?: { limit?: number }): Promise<LocalSession[]> => invokeTimed("sessions:scan-local", options),
  loadSessionTranscript: (sessionId: string, provider: ProviderId, sourcePath?: string): Promise<SessionTranscript | null> =>
    invokeTimed("sessions:load-transcript", sessionId, provider, sourcePath),
  updateSessionState: (sessionId: string, provider: ProviderId, patch: SessionStatePatch): Promise<LocalSession[]> =>
    invokeTimed("sessions:update-state", sessionId, provider, patch),
  openSessionInFinder: (sessionId: string, provider: ProviderId, cwd?: string): Promise<boolean> => invokeTimed("sessions:open-in-finder", sessionId, provider, cwd),
  openPath: (request: OpenPathRequest): Promise<boolean> => invokeTimed("paths:open", request),
  recordPerf: (events: PerfEvent[]): void => {
    if (Array.isArray(events) && events.length > 0) pushPerfEvents(events);
  },
  dumpPerf: (options?: PerfDumpOptions): Promise<PerfStoredEvent[]> => ipcRenderer.invoke("perf:dump", options || {}),
  summarizePerf: (): Promise<PerfSummary> => ipcRenderer.invoke("perf:summary"),
  onChatChunk: (callback: (chunk: ChatChunk) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, chunk: ChatChunk) => callback(chunk);
    ipcRenderer.on("agent:chunk", listener);
    return () => ipcRenderer.removeListener("agent:chunk", listener);
  }
});
