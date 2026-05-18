import type { AgentSettings, BranchInfo, ChatChunk, ChatRequest, ChatResult, LocalSession, ProjectInfo, ProviderId, RuntimeStatus, SessionTranscript } from "./shared/agent";

declare global {
  interface Window {
    codingx: {
      chat(request: ChatRequest): Promise<ChatResult>;
      runtimeStatus(): Promise<RuntimeStatus>;
      listProjects?(): Promise<ProjectInfo[]>;
      addProjectDirectory?(): Promise<{ projects: ProjectInfo[]; selectedPath: string | null }>;
      listBranches?(cwd: string): Promise<BranchInfo[]>;
      checkoutBranch?(cwd: string, branch: string): Promise<BranchInfo[]>;
      createBranch?(cwd: string, branch: string): Promise<BranchInfo[]>;
      getSettings?(): Promise<AgentSettings>;
      updateSettings?(settings: AgentSettings): Promise<AgentSettings>;
      scanLocalSessions?(options?: { limit?: number }): Promise<LocalSession[]>;
      loadSessionTranscript?(sessionId: string, provider: ProviderId): Promise<SessionTranscript | null>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
