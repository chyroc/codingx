import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AgentSettings, BranchInfo, ChatAttachment, ChatChunk, ChatRequest, ChatResult, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, ProjectInfo, ProviderId, RuntimeStatus, SessionStatePatch, SessionTranscript } from "./shared/agent.js";
import type { PerfDumpOptions, PerfEvent, PerfStoredEvent, PerfSummary } from "./shared/perf.js";

const PERF_FLUSH_MS = 1000;
const PERF_MAX_BUFFER = 500;
const perfBuffer: PerfEvent[] = [];
let perfFlushTimer: ReturnType<typeof setTimeout> | null = null;

// ---------------------------------------------------------------------------
// IPC request coalescing + TTL cache
// ---------------------------------------------------------------------------

const CHANNEL_CACHE_TTL: Record<string, number> = {
  "agent:runtime-status": 5000,
  "projects:list": 2000,
  "settings:get": 3000,
  "branches:list": 2000,
  "sessions:scan-local": 1500,
};

const INVALIDATION_MAP: Record<string, string[]> = {
  "sessions:update-state": ["sessions:scan-local"],
  "projects:add-directory": ["projects:list"],
  "branches:checkout": ["branches:list"],
  "branches:create": ["branches:list"],
  "settings:update": ["settings:get"],
};

const inflight = new Map<string, Promise<unknown>>();
const ipcCache = new Map<string, { value: unknown; expiry: number }>();

function coalescedKey(channel: string, args: unknown[]): string {
  return args.length === 0 ? channel : `${channel}\0${JSON.stringify(args)}`;
}

function invalidateChannel(channel: string): void {
  for (const key of ipcCache.keys()) {
    if (key === channel || key.startsWith(`${channel}\0`)) {
      ipcCache.delete(key);
    }
  }
}

async function invokeCoalesced<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  // Invalidate related caches for write operations
  const toInvalidate = INVALIDATION_MAP[channel];
  if (toInvalidate) {
    for (const ch of toInvalidate) invalidateChannel(ch);
  }

  const key = coalescedKey(channel, args);
  const ttl = CHANNEL_CACHE_TTL[channel];

  // Check TTL cache
  if (ttl) {
    const cached = ipcCache.get(key);
    if (cached && cached.expiry > Date.now()) {
      return cached.value as T;
    }
  }

  // Coalesce with inflight request
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;

  const promise = invokeTimed<T>(channel, ...args).then(
    (result) => {
      inflight.delete(key);
      if (ttl) {
        ipcCache.set(key, { value: result, expiry: Date.now() + ttl });
      }
      return result;
    },
    (err) => {
      inflight.delete(key);
      throw err;
    }
  );

  inflight.set(key, promise);
  return promise;
}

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
  runtimeStatus: (): Promise<RuntimeStatus> => invokeCoalesced("agent:runtime-status"),
  listProjects: (): Promise<ProjectInfo[]> => invokeCoalesced("projects:list"),
  addProjectDirectory: (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => invokeCoalesced("projects:add-directory"),
  listBranches: (cwd: string): Promise<BranchInfo[]> => invokeCoalesced("branches:list", cwd),
  checkoutBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => invokeCoalesced("branches:checkout", cwd, branch),
  createBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => invokeCoalesced("branches:create", cwd, branch),
  selectAttachments: (): Promise<ChatAttachment[]> => invokeTimed("attachments:select"),
  saveClipboardAttachments: (payloads: ClipboardAttachmentPayload[]): Promise<ChatAttachment[]> => invokeTimed("attachments:save-clipboard", payloads),
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  getSettings: (): Promise<AgentSettings> => invokeCoalesced("settings:get"),
  updateSettings: (settings: AgentSettings): Promise<AgentSettings> => invokeCoalesced("settings:update", settings),
  scanLocalSessions: (options?: { limit?: number }): Promise<LocalSession[]> => invokeCoalesced("sessions:scan-local", options),
  loadSessionTranscript: (sessionId: string, provider: ProviderId, sourcePath?: string): Promise<SessionTranscript | null> =>
    invokeCoalesced("sessions:load-transcript", sessionId, provider, sourcePath),
  updateSessionState: (sessionId: string, provider: ProviderId, patch: SessionStatePatch): Promise<LocalSession[]> =>
    invokeCoalesced("sessions:update-state", sessionId, provider, patch),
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
