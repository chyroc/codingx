import type { ChatChunk, ChatRequest, ChatResult, LocalSession, ProjectInfo, RuntimeStatus } from "./shared/agent";

declare global {
  interface Window {
    codingx: {
      chat(request: ChatRequest): Promise<ChatResult>;
      runtimeStatus(): Promise<RuntimeStatus>;
      listProjects?(): Promise<ProjectInfo[]>;
      addProjectDirectory?(): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }>;
      scanLocalSessions?(options?: { limit?: number }): Promise<LocalSession[]>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
