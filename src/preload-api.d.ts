import type { AgentSettings, BranchInfo, ChatAttachment, ChatChunk, ChatRequest, ChatResult, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, ProjectInfo, ProviderId, RuntimeStatus, SessionStatePatch, SessionTranscript } from "./shared/agent";
import type { PerfDumpOptions, PerfEvent, PerfStoredEvent, PerfSummary } from "./shared/perf";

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
      selectAttachments?(): Promise<ChatAttachment[]>;
      saveClipboardAttachments?(payloads: ClipboardAttachmentPayload[]): Promise<ChatAttachment[]>;
      pathForFile?(file: File): string;
      getSettings?(): Promise<AgentSettings>;
      updateSettings?(settings: AgentSettings): Promise<AgentSettings>;
      scanLocalSessions?(options?: { limit?: number }): Promise<LocalSession[]>;
      loadSessionTranscript?(sessionId: string, provider: ProviderId, sourcePath?: string): Promise<SessionTranscript | null>;
      updateSessionState?(sessionId: string, provider: ProviderId, patch: SessionStatePatch): Promise<LocalSession[]>;
      openSessionInFinder?(sessionId: string, provider: ProviderId, cwd?: string): Promise<boolean>;
      openPath?(request: OpenPathRequest): Promise<boolean>;
      recordPerf?(events: PerfEvent[]): void;
      dumpPerf?(options?: PerfDumpOptions): Promise<PerfStoredEvent[]>;
      summarizePerf?(): Promise<PerfSummary>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
