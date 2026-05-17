import { contextBridge, ipcRenderer } from "electron";
import type { ChatChunk, ChatRequest, ChatResult, RuntimeStatus } from "./shared/agent.js";

contextBridge.exposeInMainWorld("codingx", {
  chat: (request: ChatRequest): Promise<ChatResult> => ipcRenderer.invoke("agent:chat", request),
  runtimeStatus: (): Promise<RuntimeStatus> => ipcRenderer.invoke("agent:runtime-status"),
  onChatChunk: (callback: (chunk: ChatChunk) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, chunk: ChatChunk) => callback(chunk);
    ipcRenderer.on("agent:chunk", listener);
    return () => ipcRenderer.removeListener("agent:chunk", listener);
  }
});
