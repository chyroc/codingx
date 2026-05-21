export type ProviderId = "claude" | "codex";

export type OpenTargetAppId = "vscode" | "sublime" | "zed" | "finder" | "terminal" | "iterm2" | "ghostty" | "xcode" | "goland" | "rustrover";

export type OpenPathRequest = {
  appId: OpenTargetAppId;
  path: string;
  cwd?: string;
  line?: number;
  column?: number;
};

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

export type ChatAttachmentKind = "image" | "file";

export type ChatAttachmentSource = "dialog" | "clipboard";

export type ChatAttachment = {
  id: string;
  name: string;
  path: string;
  kind: ChatAttachmentKind;
  mediaType?: string;
  size?: number;
  source?: ChatAttachmentSource;
};

export type ClipboardAttachmentPayload = {
  name: string;
  mediaType?: string;
  dataBase64: string;
};

export type ChatRequest = {
  provider: ProviderId;
  prompt: string;
  attachments?: ChatAttachment[];
  cwd?: string;
  launchProfileId?: string;
  launchProfile?: AgentLaunchProfile;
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

export type SessionImage = {
  path?: string;
  dataUrl?: string;
  mediaType?: string;
};

export type SessionTurn = {
  id: string;
  userText: string;
  userImages?: SessionImage[];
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

export type AgentLaunchProfile = {
  id: string;
  provider: ProviderId;
  name: string;
  enabled: boolean;
  command?: string;
  args?: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "max";
  env: AgentEnvironmentVariable[];
};

export type AgentShortcutSettings = Record<string, string[]>;

export type AgentSettings = {
  launchProfiles: Record<ProviderId, AgentLaunchProfile[]>;
  shortcuts: AgentShortcutSettings;
};
