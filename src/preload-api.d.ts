import type { ChatChunk, ChatRequest, ChatResult, LocalSession, RuntimeStatus } from "./shared/agent";

declare global {
  interface Window {
    codingx: {
      chat(request: ChatRequest): Promise<ChatResult>;
      runtimeStatus(): Promise<RuntimeStatus>;
      scanLocalSessions?(options?: { limit?: number }): Promise<LocalSession[]>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
