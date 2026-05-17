export type ProviderId = "claude" | "codex";

export type AgentRole = "user" | "assistant" | "system" | "tool";

export type AgentMessage = {
  id: string;
  role: AgentRole;
  provider: ProviderId;
  content: string;
  timestamp: number;
  status?: "streaming" | "complete" | "error";
};

export type ChatRequest = {
  provider: ProviderId;
  prompt: string;
  cwd?: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "max";
  sessionId?: string;
};

export type ChatChunk = {
  sessionId: string;
  provider: ProviderId;
  kind: "status" | "assistant" | "tool" | "error" | "done";
  text?: string;
  raw?: unknown;
};

export type ChatResult = {
  sessionId: string;
  provider: ProviderId;
  text: string;
};

export type RuntimeStatus = {
  claude: boolean;
  codex: boolean;
  cwd: string;
};

export type LocalSession = {
  id: string;
  provider: ProviderId;
  cwd: string;
  preview: string;
  createdAt: number;
  updatedAt: number;
  name: string | null;
};

export type ProjectInfo = {
  path: string;
  name: string;
};
