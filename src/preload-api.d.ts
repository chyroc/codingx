import type { ChatChunk, ChatRequest, ChatResult, LocalSession, ProjectInfo, ProviderId, RuntimeStatus, SessionTranscript } from "./shared/agent";

declare global {
  interface Window {
    codingx: {
      chat(request: ChatRequest): Promise<ChatResult>;
      runtimeStatus(): Promise<RuntimeStatus>;
      listProjects?(): Promise<ProjectInfo[]>;
      addProjectDirectory?(): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }>;
      scanLocalSessions?(options?: { limit?: number }): Promise<LocalSession[]>;
      loadSessionTranscript?(sessionId: string, provider: ProviderId): Promise<SessionTranscript | null>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
