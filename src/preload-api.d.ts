import type { ChatChunk, ChatRequest, ChatResult, RuntimeStatus } from "./shared/agent";

declare global {
  interface Window {
    codingx: {
      chat(request: ChatRequest): Promise<ChatResult>;
      runtimeStatus(): Promise<RuntimeStatus>;
      onChatChunk(callback: (chunk: ChatChunk) => void): () => void;
    };
  }
}

export {};
