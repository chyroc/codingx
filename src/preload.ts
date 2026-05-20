import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { AgentSettings, BranchInfo, ChatAttachment, ChatChunk, ChatRequest, ChatResult, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, ProjectInfo, ProviderId, RuntimeStatus, SessionStatePatch, SessionTranscript } from "./shared/agent.js";

contextBridge.exposeInMainWorld("codingx", {
  chat: (request: ChatRequest): Promise<ChatResult> => ipcRenderer.invoke("agent:chat", request),
  runtimeStatus: (): Promise<RuntimeStatus> => ipcRenderer.invoke("agent:runtime-status"),
  listProjects: (): Promise<ProjectInfo[]> => ipcRenderer.invoke("projects:list"),
  addProjectDirectory: (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => ipcRenderer.invoke("projects:add-directory"),
  listBranches: (cwd: string): Promise<BranchInfo[]> => ipcRenderer.invoke("branches:list", cwd),
  checkoutBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => ipcRenderer.invoke("branches:checkout", cwd, branch),
  createBranch: (cwd: string, branch: string): Promise<BranchInfo[]> => ipcRenderer.invoke("branches:create", cwd, branch),
  selectAttachments: (): Promise<ChatAttachment[]> => ipcRenderer.invoke("attachments:select"),
  saveClipboardAttachments: (payloads: ClipboardAttachmentPayload[]): Promise<ChatAttachment[]> => ipcRenderer.invoke("attachments:save-clipboard", payloads),
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  getSettings: (): Promise<AgentSettings> => ipcRenderer.invoke("settings:get"),
  updateSettings: (settings: AgentSettings): Promise<AgentSettings> => ipcRenderer.invoke("settings:update", settings),
  scanLocalSessions: (options?: { limit?: number }): Promise<LocalSession[]> => ipcRenderer.invoke("sessions:scan-local", options),
  loadSessionTranscript: (sessionId: string, provider: ProviderId, sourcePath?: string): Promise<SessionTranscript | null> =>
    ipcRenderer.invoke("sessions:load-transcript", sessionId, provider, sourcePath),
  updateSessionState: (sessionId: string, provider: ProviderId, patch: SessionStatePatch): Promise<LocalSession[]> =>
    ipcRenderer.invoke("sessions:update-state", sessionId, provider, patch),
  openSessionInFinder: (sessionId: string, provider: ProviderId, cwd?: string): Promise<boolean> => ipcRenderer.invoke("sessions:open-in-finder", sessionId, provider, cwd),
  openPath: (request: OpenPathRequest): Promise<boolean> => ipcRenderer.invoke("paths:open", request),
  onChatChunk: (callback: (chunk: ChatChunk) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, chunk: ChatChunk) => callback(chunk);
    ipcRenderer.on("agent:chunk", listener);
    return () => ipcRenderer.removeListener("agent:chunk", listener);
  }
});
