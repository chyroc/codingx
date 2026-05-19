export type ProviderId = "claude" | "codex";

export type AgentPermissionMode = "default" | "auto" | "full";

export type AgentRunMode = "local" | "worktree";

export type BranchSelectionMode = "clean" | "working";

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
  permissionMode?: AgentPermissionMode;
  runMode?: AgentRunMode;
  branch?: string;
  branchMode?: BranchSelectionMode;
  sessionId?: string;
  env?: Record<string, string>;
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
  sourcePath?: string;
  pinned?: boolean;
  pinnedAt?: number;
  archived?: boolean;
  unread?: boolean;
  running?: boolean;
};

export type SessionStatePatch = {
  name?: string | null;
  pinned?: boolean;
  archived?: boolean;
  unread?: boolean;
  running?: boolean;
};

export type SessionItemKind = "assistant" | "reasoning" | "tool" | "command" | "file_change" | "subagent" | "system";

export type SessionItemStatus = "pending" | "running" | "completed" | "failed";

export type SessionItem = {
  id: string;
  kind: SessionItemKind;
  title: string;
  text?: string;
  input?: string;
  output?: string;
  status?: SessionItemStatus;
  timestamp?: number;
  toolName?: string;
  callId?: string;
  agentName?: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export type SessionTurn = {
  id: string;
  userText: string;
  startedAt?: number;
  completedAt?: number;
  status: "running" | "completed";
  items: SessionItem[];
  finalAnswer?: string;
};

export type SessionTranscript = {
  id: string;
  provider: ProviderId;
  cwd: string;
  title: string;
  createdAt?: number;
  updatedAt?: number;
  turns: SessionTurn[];
};

export type ProjectInfo = {
  path: string;
  name: string;
};

export type BranchInfo = {
  name: string;
  current: boolean;
  ref?: string;
  remote?: boolean;
  mode?: BranchSelectionMode;
  dirty?: boolean;
};

export type AgentEnvironmentVariable = {
  key: string;
  value: string;
  enabled: boolean;
};

export type AgentShortcutSettings = Record<string, string[]>;

export type AgentSettings = {
  env: Record<ProviderId, AgentEnvironmentVariable[]>;
  shortcuts: AgentShortcutSettings;
};
