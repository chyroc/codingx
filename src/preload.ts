import { contextBridge, ipcRenderer } from "electron";
import type { ChatChunk, ChatRequest, ChatResult, LocalSession, ProjectInfo, RuntimeStatus } from "./shared/agent.js";

contextBridge.exposeInMainWorld("codingx", {
  chat: (request: ChatRequest): Promise<ChatResult> => ipcRenderer.invoke("agent:chat", request),
  runtimeStatus: (): Promise<RuntimeStatus> => ipcRenderer.invoke("agent:runtime-status"),
  listProjects: (): Promise<ProjectInfo[]> => ipcRenderer.invoke("projects:list"),
  addProjectDirectory: (): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }> => ipcRenderer.invoke("projects:add-directory"),
  scanLocalSessions: (options?: { limit?: number }): Promise<LocalSession[]> => ipcRenderer.invoke("sessions:scan-local", options),
  onChatChunk: (callback: (chunk: ChatChunk) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, chunk: ChatChunk) => callback(chunk);
    ipcRenderer.on("agent:chunk", listener);
    return () => ipcRenderer.removeListener("agent:chunk", listener);
  }
});
