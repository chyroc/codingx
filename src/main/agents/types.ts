import type { ChatChunk, ChatRequest, ChatResult } from "../../shared/agent.js";

export type ChunkEmitter = (chunk: ChatChunk) => void;

export type AgentAdapter = {
  run(request: ChatRequest, emit: ChunkEmitter): Promise<ChatResult>;
};

export type JsonRpcMessage = {
  id?: number | string;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message?: string; code?: number; data?: unknown };
};
