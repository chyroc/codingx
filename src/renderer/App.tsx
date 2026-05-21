import { memo, type ClipboardEvent as ReactClipboardEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bot,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock3,
  Clipboard,
  Code2,
  Command,
  CornerUpRight,
  Edit3,
  FileText,
  Folder,
  FolderPlus,
  Gauge,
  GitBranch,
  Grid2X2,
  Hand,
  History,
  Info,
  Laptop,
  Mic,
  MoreHorizontal,
  PanelLeft,
  Pin,
  Play,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TerminalSquare,
  Trash2,
  X,
  Zap
} from "lucide-react";
import type { AgentEnvironmentVariable, AgentLaunchProfile, AgentMessage, AgentPermissionMode, AgentRunMode, AgentSettings, AgentShortcutSettings, BranchInfo, BranchSelectionMode, ChatAttachment, ChatChunk, ClipboardAttachmentPayload, LocalSession, OpenPathRequest, OpenTargetAppId, ProjectInfo, ProviderId, SessionImage, SessionItem, SessionStatePatch, SessionTranscript, SessionTurn } from "../shared/agent";
import { resolveProjectName } from "../shared/worktree-path";

const providerCopy: Record<ProviderId, { name: string; subtitle: string; model: string }> = {
  claude: {
    name: "Claude Agent",
    subtitle: "Agent SDK streaming",
    model: "Claude"
  },
  codex: {
    name: "Codex",
    subtitle: "App-server protocol",
    model: "5.5"
  }
};

type SidebarOrganizeMode = "project" | "recentProject" | "time";
type SidebarSortMode = "createdAt" | "updatedAt";
type SidebarSubmenu = "organize" | "sort" | null;
type CodexModelId = "gpt-5.5" | "gpt-5.4";
type CodexSpeed = "standard" | "fast";
type ClaudeModelId = "default" | "sonnet" | "sonnet-1m" | "haiku" | "opus-1m";
type ModelSubmenu = "codexModel" | "codexSpeed" | "claudeModel" | null;
type SettingsSectionKey = "general" | "appearance" | "configuration" | "personalization" | "shortcuts" | "mcp" | "hooks" | "connections" | "git" | "environment" | "worktrees" | "browser" | "archived" | "usage";
type ShortcutDefinition = {
  id: string;
  name: string;
  description: string;
  defaultBindings: string[];
};
type LiveActivity = {
  phase: "thinking" | "tool";
  text: string;
  startedAt: number;
  updatedAt: number;
  details: string[];
};
type OpenTargetOption = {
  value: OpenTargetAppId;
  label: string;
  iconLabel: string;
  tone: string;
};
type OpenableFile = {
  path: string;
  line?: number;
  column?: number;
};
type MarkdownRenderOptions = {
  onOpenFile?: (file: OpenableFile) => void;
  openTargetApp?: OpenTargetAppId;
  showDocumentLinks?: boolean;
};
type MarkdownBlock =
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }
  | { type: "code"; language: string; code: string };
type DocumentLink = OpenableFile & {
  name: string;
  extension: string;
};
type MemoryCitationEntry = {
  file: string;
  range: string;
  note: string;
};
type ToolStackEntry =
  | { type: "item"; item: SessionItem }
  | { type: "group"; id: string; items: SessionItem[] };
type SessionMenuAnchor = {
  session: LocalSession;
  x: number;
  y: number;
};
type CompletedSessionResolution = {
  session: LocalSession | null;
  sessions: LocalSession[];
};

const SIDEBAR_WIDTH_STORAGE_KEY = "codingx:sidebar-width";
const OPEN_TARGET_STORAGE_KEY = "codingx:open-target-app";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "codingx:sidebar-collapsed";
const SIDEBAR_DEFAULT_WIDTH = 350;
const SIDEBAR_LEGACY_DEFAULT_WIDTH = 440;
const SIDEBAR_MIN_WIDTH = 300;
const SIDEBAR_MAX_WIDTH = 560;
const TOOL_GROUP_COLLAPSE_THRESHOLD = 3;
const COMPLETED_SESSION_SCAN_ATTEMPTS = 3;
const COMPLETED_SESSION_SCAN_DELAY_MS = 500;

function createLiveActivity(phase: LiveActivity["phase"], text: string, details: string[] = []): LiveActivity {
  const now = Date.now();
  return { phase, text, startedAt: now, updatedAt: now, details };
}

function summarizeLiveDetail(text: string | undefined): string {
  return cleanDisplayText(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join("\n");
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

function readStoredSidebarWidth(): number {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;

  const storedWidth = Number(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
  if (Number.isFinite(storedWidth) && storedWidth <= SIDEBAR_LEGACY_DEFAULT_WIDTH) return SIDEBAR_DEFAULT_WIDTH;
  return Number.isFinite(storedWidth) ? clampSidebarWidth(storedWidth) : SIDEBAR_DEFAULT_WIDTH;
}

function readStoredSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
}

function attachmentKey(attachment: ChatAttachment): string {
  return attachment.path || `${attachment.name}:${attachment.size ?? 0}`;
}

function isImageType(mediaType?: string): boolean {
  return Boolean(mediaType?.startsWith("image/"));
}

function fallbackClipboardFileName(mediaType?: string): string {
  if (mediaType === "image/png") return "pasted-image.png";
  if (mediaType === "image/jpeg") return "pasted-image.jpg";
  if (mediaType === "image/gif") return "pasted-image.gif";
  if (mediaType === "image/webp") return "pasted-image.webp";
  return "pasted-file.bin";
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read clipboard file"));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

function formatUserMessageContent(text: string, attachments: ChatAttachment[]): string {
  if (attachments.length === 0) return text;
  const attachmentText = attachments.map((attachment) => `- ${attachment.name}`).join("\n");
  return [text, `附件:\n${attachmentText}`].filter(Boolean).join("\n\n");
}

function formatAttachmentSize(size?: number): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 102.4) / 10} KB`;
  return `${Math.round(size / 1024 / 102.4) / 10} MB`;
}

const effortOptions: Array<{ value: "low" | "medium" | "high" | "max"; label: string }> = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "max", label: "超高" }
];

const codexModelOptions: Array<{ value: CodexModelId; label: string }> = [
  { value: "gpt-5.5", label: "GPT-5.5" },
  { value: "gpt-5.4", label: "GPT-5.4" }
];

const codexSpeedOptions: Array<{ value: CodexSpeed; label: string; description: string }> = [
  { value: "standard", label: "标准", description: "默认速度，常规用量" },
  { value: "fast", label: "快速", description: "1.5 倍速，用量增加" }
];

const claudeModelOptions: Array<{ value: ClaudeModelId; label: string }> = [
  { value: "default", label: "Sonnet" },
  { value: "sonnet", label: "Sonnet" },
  { value: "sonnet-1m", label: "Sonnet (1M context)" },
  { value: "haiku", label: "Haiku" },
  { value: "opus-1m", label: "Opus (1M context)" }
];

const permissionOptions: Array<{ value: AgentPermissionMode; label: string; icon: ReactNode }> = [
  { value: "default", label: "默认权限", icon: <Hand size={15} /> },
  { value: "auto", label: "自动审查", icon: <ShieldCheck size={15} /> },
  { value: "full", label: "完全访问权限", icon: <ShieldAlert size={15} /> }
];

const runModeOptions: Array<{ value: AgentRunMode; label: string; icon: ReactNode }> = [
  { value: "local", label: "在本地处理", icon: <Laptop size={16} /> },
  { value: "worktree", label: "新工作树", icon: <CornerUpRight size={16} /> }
];

const openTargetOptions: OpenTargetOption[] = [
  { value: "vscode", label: "VS Code", iconLabel: "VS", tone: "blue" },
  { value: "sublime", label: "Sublime Text", iconLabel: "S", tone: "amber" },
  { value: "zed", label: "Zed", iconLabel: "Z", tone: "dark" },
  { value: "finder", label: "Finder", iconLabel: "F", tone: "sky" },
  { value: "terminal", label: "Terminal", iconLabel: ">_", tone: "terminal" },
  { value: "iterm2", label: "iTerm2", iconLabel: "i2", tone: "terminal" },
  { value: "ghostty", label: "Ghostty", iconLabel: "G", tone: "indigo" },
  { value: "xcode", label: "Xcode", iconLabel: "X", tone: "blue" },
  { value: "goland", label: "GoLand", iconLabel: "Go", tone: "green" },
  { value: "rustrover", label: "RustRover", iconLabel: "RR", tone: "orange" }
];

const defaultAgentSettings: AgentSettings = {
  launchProfiles: {
    claude: [],
    codex: []
  },
  shortcuts: {}
};

const shortcutDefinitions: ShortcutDefinition[] = [
  { id: "archive-chat", name: "归档聊天", description: "Archive the current chat", defaultBindings: ["Shift+Meta+A"] },
  { id: "new-chat", name: "新对话", description: "Start a new chat", defaultBindings: ["Meta+N", "Shift+Meta+O"] },
  { id: "open-side-chat", name: "打开侧边聊天", description: "Open the current chat in a side chat", defaultBindings: [] },
  { id: "open-current-chat-new-window", name: "在新窗口中打开", description: "Open the current chat in a new window", defaultBindings: [] },
  { id: "quick-chat", name: "新建快速对话", description: "Start a lightweight chat in the quick composer", defaultBindings: ["Alt+Meta+N"] },
  { id: "pin-chat", name: "切换置顶状态", description: "Pin or unpin the current chat", defaultBindings: ["Alt+Meta+P"] },
  { id: "find-current-chat", name: "查找", description: "Search the current chat", defaultBindings: ["Meta+F"] },
  { id: "focus-browser-address", name: "聚焦浏览器地址栏", description: "Focus the in-app browser address bar", defaultBindings: ["Meta+L"] },
  { id: "history-back", name: "返回", description: "Go back in navigation history", defaultBindings: ["Meta+["] },
  { id: "history-forward", name: "前进", description: "Go forward in navigation history", defaultBindings: ["Meta+]"] },
  { id: "next-chat", name: "下一个对话", description: "Switch to the next chat", defaultBindings: ["Shift+Meta+]"] },
  { id: "previous-chat", name: "上一个对话", description: "Switch to the previous chat", defaultBindings: ["Shift+Meta+["] },
  { id: "open-browser-tab", name: "打开浏览器标签页", description: "Open a browser tab", defaultBindings: ["Meta+T"] },
  { id: "open-review-tab", name: "打开审阅标签页", description: "Open the review tab", defaultBindings: [] },
  { id: "toggle-browser-panel", name: "显示/隐藏浏览器面板", description: "Show or hide the browser panel", defaultBindings: ["Shift+Meta+B"] },
  { id: "toggle-sidebar", name: "切换边栏", description: "Show or hide the sidebar", defaultBindings: ["Meta+B"] },
  { id: "toggle-side-panel", name: "切换侧边栏", description: "Show or hide the side panel", defaultBindings: ["Alt+Meta+B"] },
  { id: "toggle-terminal", name: "切换终端", description: "Show or hide the terminal panel", defaultBindings: ["Meta+J"] },
  { id: "open-folder", name: "打开文件夹", description: "Add a local project to Codex", defaultBindings: ["Meta+O"] },
  { id: "reload-skills", name: "强制重新加载技能", description: "Refresh the skill catalog for the current conversation", defaultBindings: [] },
  { id: "go-to-skills", name: "前往技能", description: "Browse installed and recommended skills", defaultBindings: [] },
  { id: "install-workspace", name: "安装 Codex 工作空间", description: "Install dependencies for advanced local features", defaultBindings: [] },
  { id: "keyboard-shortcuts", name: "键盘快捷方式", description: "Customize keyboard shortcuts", defaultBindings: [] },
  { id: "open-mcp-settings", name: "MCP", description: "Configure MCP servers", defaultBindings: [] },
  { id: "personalization-settings", name: "个性", description: "Adjust tone and response style", defaultBindings: [] },
  { id: "feedback", name: "反馈", description: "Send product feedback to the Codex team", defaultBindings: [] },
  { id: "sign-out", name: "注销", description: "Sign out of Codex", defaultBindings: [] },
  { id: "manage-automations", name: "管理自动化功能", description: "Create or manage automations from the current app", defaultBindings: [] },
  { id: "open-pet-overlay", name: "唤醒宠物", description: "Open the pet overlay", defaultBindings: [] },
  { id: "open-voice-control", name: "打开控制窗口", description: "Open the voice control window", defaultBindings: [] },
  { id: "open-settings", name: "设置", description: "Open Codex settings", defaultBindings: ["Meta+,"] },
  { id: "approve-request", name: "Approve request", description: "Approve the active request", defaultBindings: ["Enter"] },
  { id: "decline-request", name: "Decline request", description: "Decline the active request", defaultBindings: ["Escape"] },
  { id: "close", name: "Close", description: "Close the active tab or window", defaultBindings: ["Meta+W"] },
  { id: "open-model-picker", name: "打开模型选择器", description: "Open the composer model picker", defaultBindings: ["Control+Shift+M"] },
  { id: "start-dictation", name: "开始听写", description: "Start dictation in the current composer", defaultBindings: ["Control+Shift+D"] },
  { id: "toggle-voice-mode", name: "切换语音模式", description: "Start or stop voice mode", defaultBindings: ["Control+Shift+V"] },
  { id: "copy-markdown", name: "复制为 Markdown", description: "Copy the current chat as Markdown", defaultBindings: [] },
  { id: "copy-conversation-path", name: "Copy conversation path", description: "Copy the current chat path", defaultBindings: ["Alt+Shift+Meta+C"] },
  { id: "copy-deeplink", name: "Copy deeplink", description: "Copy a deeplink to the current chat", defaultBindings: ["Alt+Meta+L"] },
  { id: "copy-session-id", name: "Copy session id", description: "Copy the current chat session ID", defaultBindings: ["Alt+Meta+C"] },
  { id: "copy-working-directory", name: "Copy working directory", description: "Copy the current chat working directory", defaultBindings: ["Shift+Meta+C"] },
  { id: "hold-dictation", name: "按住听写快捷键", description: "Hold anywhere on desktop to dictate where supported", defaultBindings: [] },
  { id: "toggle-dictation", name: "切换听写快捷键", description: "Press once anywhere on desktop to dictate where supported", defaultBindings: [] },
  { id: "force-reload-browser-page", name: "Force Reload Browser Page", description: "Force reload the active browser page", defaultBindings: ["Shift+Meta+R"] },
  { id: "toggle-popout-window", name: "弹出窗口快捷键", description: "Show or hide Popout Window from anywhere", defaultBindings: [] },
  { id: "new-window", name: "New Window", description: "Open a new window", defaultBindings: ["Shift+Meta+N"] },
  { id: "next-recent-chat", name: "下一个最近查看的聊天", description: "Cycle to the next recently viewed chat", defaultBindings: ["Control+Tab"] },
  { id: "open-command-menu", name: "Open command menu", description: "Open the command menu", defaultBindings: ["Meta+K", "Shift+Meta+P"] },
  { id: "previous-recent-chat", name: "上一个最近查看的聊天", description: "Cycle to the previous recently viewed chat", defaultBindings: ["Control+Shift+Tab"] },
  { id: "reload-browser-page", name: "Reload Browser Page", description: "Reload the active browser page", defaultBindings: ["Meta+R"] },
  { id: "rename-chat", name: "Rename chat", description: "Rename the current chat", defaultBindings: ["Alt+Meta+R"] },
  { id: "search-chats", name: "Search Chats...", description: "Search chats", defaultBindings: ["Meta+G"] },
  { id: "search-files", name: "Search Files...", description: "Search files", defaultBindings: ["Meta+P"] },
  { id: "show-keyboard-shortcuts", name: "显示键盘快捷键", description: "Show the shortcuts available right now", defaultBindings: ["Shift+Meta+/"] },
  ...Array.from({ length: 9 }, (_, index): ShortcutDefinition => ({
    id: `open-slot-${index + 1}`,
    name: `转到聊天 ${index + 1}`,
    description: "Open the visible chat in this shortcut slot",
    defaultBindings: [`Meta+${index + 1}`]
  })),
  { id: "toggle-file-tree", name: "Toggle File Tree", description: "Toggle the file tree panel", defaultBindings: ["Shift+Meta+E"] },
  { id: "start-trace-recording", name: "Start Trace Recording", description: "Start or stop trace recording", defaultBindings: ["Shift+Meta+S"] }
];

export function App() {
  const [provider, setProvider] = useState<ProviderId>("codex");
  const [prompt, setPrompt] = useState("");
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [liveActivity, setLiveActivity] = useState<LiveActivity | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [cwd, setCwd] = useState("");
  const [codexModel, setCodexModel] = useState<CodexModelId>("gpt-5.5");
  const [codexSpeed, setCodexSpeed] = useState<CodexSpeed>("fast");
  const [claudeModel, setClaudeModel] = useState<ClaudeModelId>("default");
  const [claudeFast, setClaudeFast] = useState(false);
  const [selectedLaunchProfiles, setSelectedLaunchProfiles] = useState<Record<ProviderId, string | null>>({ claude: null, codex: null });
  const [effort, setEffort] = useState<"low" | "medium" | "high" | "max">("high");
  const [permissionMode, setPermissionMode] = useState<AgentPermissionMode>("full");
  const [runMode, setRunMode] = useState<AgentRunMode>("local");
  const [openTargetApp, setOpenTargetApp] = useState<OpenTargetAppId>(readStoredOpenTargetApp);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [permissionMenuOpen, setPermissionMenuOpen] = useState(false);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);
  const [sessionSearchOpen, setSessionSearchOpen] = useState(false);
  const [sessionMenu, setSessionMenu] = useState<SessionMenuAnchor | null>(null);
  const [renameSessionTarget, setRenameSessionTarget] = useState<LocalSession | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readStoredSidebarCollapsed);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionKey>("general");
  const [agentSettings, setAgentSettings] = useState<AgentSettings>(defaultAgentSettings);
  const [sessions, setSessions] = useState<LocalSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [selectedSession, setSelectedSession] = useState<LocalSession | null>(null);
  const [selectedTranscript, setSelectedTranscript] = useState<SessionTranscript | null>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [pendingTranscriptHydrationKey, setPendingTranscriptHydrationKey] = useState<string | null>(null);
  const [detailPanelOpen, setDetailPanelOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [branchName, setBranchName] = useState("master");
  const [branchRef, setBranchRef] = useState("master");
  const [branchMode, setBranchMode] = useState<BranchSelectionMode>("clean");
  const [branchesLoading, setBranchesLoading] = useState(false);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const transcriptCacheRef = useRef(new Map<string, SessionTranscript | null>());
  const pendingTranscriptHydrationKeyRef = useRef<string | null>(null);
  const liveToolCountRef = useRef(0);
  const selectedSessionRef = useRef<LocalSession | null>(null);
  const isRunningRef = useRef(false);
  const agentSettingsRef = useRef(defaultAgentSettings);
  const foregroundChunkSessionRef = useRef<{ id: string; provider: ProviderId } | null>(null);
  const runningSessionKeysRef = useRef(new Set<string>());
  const unreadSessionKeysRef = useRef(new Set<string>());
  const completedSessionKeysRef = useRef(new Set<string>());

  const activeProvider = providerCopy[provider];
  const launchProfiles = agentSettings.launchProfiles;
  const selectedLaunchProfile = selectedProfile(launchProfiles[provider], selectedLaunchProfiles[provider]);
  const compactCwd = resolveProjectName(cwd);
  const projectOptions = useMemo(() => ensureCurrentProject(projects, cwd), [cwd, projects]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    window.localStorage.setItem(OPEN_TARGET_STORAGE_KEY, openTargetApp);
  }, [openTargetApp]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    let active = true;
    const codingx = window.codingx;

    if (!codingx) {
      setSessionsLoading(false);
      return () => {
        active = false;
      };
    }

    void codingx.runtimeStatus().then((runtime) => {
      if (!active) return;
      setCwd(runtime.cwd);
    });

    if (codingx.listProjects) {
      void codingx.listProjects()
        .then((storedProjects) => {
          if (active) setProjects(storedProjects);
        })
        .catch(() => {
          if (active) setProjects([]);
        });
    }

    const scanLocalSessions = codingx.scanLocalSessions;
    if (scanLocalSessions) {
      void scanLocalSessions({ limit: 50 })
        .then((localSessions) => {
          if (active) setSessions(localSessions);
        })
        .catch(() => {
          if (active) setSessions([]);
        })
        .finally(() => {
          if (active) setSessionsLoading(false);
        });
    } else {
      setSessionsLoading(false);
    }

    const unsubscribe = codingx.onChatChunk((chunk) => {
      applyChunk(chunk);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: isRunning ? "auto" : "smooth" });
  }, [messages, isRunning]);

  useEffect(() => {
    pendingTranscriptHydrationKeyRef.current = pendingTranscriptHydrationKey;
  }, [pendingTranscriptHydrationKey]);

  useEffect(() => {
    if (!pendingTranscriptHydrationKey || transcriptLoading || isRunning || !selectedSession || !selectedTranscript) return;
    if (sessionKey(selectedSession) !== pendingTranscriptHydrationKey) return;
    if (selectedTranscript.id !== selectedSession.id || selectedTranscript.provider !== selectedSession.provider) return;
    if (selectedTranscript.turns.length === 0) return;

    setMessages([]);
    setLiveActivity(null);
    setPendingTranscriptHydrationKey(null);
  }, [isRunning, pendingTranscriptHydrationKey, selectedSession, selectedTranscript, transcriptLoading]);

  useEffect(() => {
    if (!projectMenuOpen && !modeMenuOpen && !branchMenuOpen && !providerMenuOpen && !permissionMenuOpen) return;

    const closeContextMenus = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".context-pill, .project-menu, .mode-menu, .branch-menu, .model-text, .provider-menu, .model-submenu, .permission-chip, .permission-menu")) return;

      setProjectMenuOpen(false);
      setModeMenuOpen(false);
      setBranchMenuOpen(false);
      setProviderMenuOpen(false);
      setPermissionMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeContextMenus, true);
    return () => document.removeEventListener("pointerdown", closeContextMenus, true);
  }, [branchMenuOpen, modeMenuOpen, permissionMenuOpen, projectMenuOpen, providerMenuOpen]);

  useEffect(() => {
    if (!sessionMenu) return;

    const closeSessionMenu = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".session-context-menu, .conversation-row-menu, .conversation-pin-button, .chat-header-more")) return;
      setSessionMenu(null);
    };

    document.addEventListener("pointerdown", closeSessionMenu, true);
    return () => document.removeEventListener("pointerdown", closeSessionMenu, true);
  }, [sessionMenu]);

  useEffect(() => {
    selectedSessionRef.current = selectedSession;
  }, [selectedSession]);

  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  useEffect(() => {
    agentSettingsRef.current = agentSettings;
  }, [agentSettings]);

  useEffect(() => {
    let active = true;
    const getSettings = window.codingx?.getSettings;
    if (!getSettings) {
      return () => {
        active = false;
      };
    }

    void getSettings()
      .then((nextSettings) => {
        if (active) setAgentSettings(normalizeRendererSettings(nextSettings));
      })
      .catch(() => {
        if (active) setAgentSettings(defaultAgentSettings);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const pressed = keyboardEventToShortcut(event);
      if (!pressed) return;

      const target = event.target instanceof Element ? event.target : null;
      if (isEditableShortcutTarget(target, pressed)) return;

      const definition = shortcutDefinitions.find((item) =>
        shortcutBindingsFor(agentSettingsRef.current, item).some((binding) => shortcutBindingMatches(binding, pressed))
      );
      if (!definition) return;

      if (runShortcut(definition.id)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [cwd, selectedSession, sessions, settingsOpen]);

  useEffect(() => {
    let active = true;
    const session = selectedSession;

    if (!session) {
      setSelectedTranscript(null);
      setTranscriptLoading(false);
      return () => {
        active = false;
      };
    }

    const cacheKey = `${session.provider}:${session.id}`;
    const loadSessionTranscript = window.codingx?.loadSessionTranscript;
    if (!loadSessionTranscript) {
      setSelectedTranscript(null);
      setTranscriptLoading(false);
      return () => {
        active = false;
      };
    }

    const isHydratingCompletedTurn = pendingTranscriptHydrationKeyRef.current === cacheKey;
    if (!isHydratingCompletedTurn) {
      setSelectedTranscript(null);
    }
    setTranscriptLoading(true);

    const applyLoadedTranscript = (loaded: SessionTranscript | null) => {
      if (!active) return;
      setSelectedTranscript(loaded);
      if (
        isHydratingCompletedTurn &&
        loaded &&
        loaded.id === session.id &&
        loaded.provider === session.provider &&
        loaded.turns.length > 0
      ) {
        setMessages([]);
        setLiveActivity(null);
        pendingTranscriptHydrationKeyRef.current = null;
        setPendingTranscriptHydrationKey(null);
      }
    };

    if (transcriptCacheRef.current.has(cacheKey)) {
      const cachedTranscript = transcriptCacheRef.current.get(cacheKey) ?? null;
      const frame = requestAnimationFrame(() => {
        if (!active) return;
        applyLoadedTranscript(cachedTranscript);
        setTranscriptLoading(false);
      });
      return () => {
        active = false;
        cancelAnimationFrame(frame);
      };
    }

    void loadSessionTranscript(session.id, session.provider, session.sourcePath)
      .then((transcript) => {
        transcriptCacheRef.current.set(cacheKey, transcript);
        applyLoadedTranscript(transcript);
      })
      .catch(() => {
        transcriptCacheRef.current.set(cacheKey, null);
        applyLoadedTranscript(null);
      })
      .finally(() => {
        if (active) setTranscriptLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedSession]);

  useEffect(() => {
    let active = true;
    const listBranches = window.codingx?.listBranches;

    if (!listBranches) {
      setBranches([]);
      setBranchName("master");
      setBranchRef("master");
      setBranchMode("clean");
      return () => {
        active = false;
      };
    }

    setBranchesLoading(true);
    void listBranches(cwd)
      .then((projectBranches) => {
        if (!active) return;
        setBranches(projectBranches);
        applySelectedBranchState(preferredBranch(projectBranches));
      })
      .catch(() => {
        if (!active) return;
        setBranches([]);
        setBranchName("master");
        setBranchRef("master");
        setBranchMode("clean");
      })
      .finally(() => {
        if (active) setBranchesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [cwd]);

  function closeFloatingMenus() {
    setSidebarMenuOpen(false);
    setSessionSearchOpen(false);
    setSessionMenu(null);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
  }

  function openPath(request: Omit<OpenPathRequest, "appId">, appId = openTargetApp) {
    void window.codingx?.openPath?.({ ...request, appId });
  }

  function selectOpenTargetApp(appId: OpenTargetAppId) {
    setOpenTargetApp(appId);
    openPath({ path: cwd }, appId);
  }

  function openSettings(section: SettingsSectionKey = "general") {
    setSettingsSection(section);
    closeFloatingMenus();
    setSettingsOpen(true);
  }

  function selectAdjacentSession(delta: number) {
    const selectableSessions = sessions.filter((session) => !session.archived);
    if (selectableSessions.length === 0) return false;
    const currentIndex = selectedSession ? selectableSessions.findIndex((session) => sameSession(session, selectedSession)) : -1;
    const nextIndex =
      currentIndex < 0
        ? delta > 0
          ? 0
          : selectableSessions.length - 1
        : (currentIndex + delta + selectableSessions.length) % selectableSessions.length;
    const nextSession = selectableSessions[nextIndex];
    if (!nextSession) return false;
    selectSession(nextSession);
    return true;
  }

  function runShortcut(shortcutId: string): boolean {
    if (shortcutId.startsWith("open-slot-")) {
      const index = Number(shortcutId.replace("open-slot-", "")) - 1;
      const session = sessions.filter((item) => !item.archived)[index];
      if (!session) return false;
      selectSession(session);
      return true;
    }

    switch (shortcutId) {
      case "new-chat":
      case "quick-chat":
        startNewChat();
        return true;
      case "pin-chat":
        if (!selectedSession) return false;
        void updateLocalSessionState(selectedSession, { pinned: !selectedSession.pinned });
        return true;
      case "archive-chat":
        if (!selectedSession) return false;
        void updateLocalSessionState(selectedSession, { archived: true });
        return true;
      case "keyboard-shortcuts":
      case "show-keyboard-shortcuts":
        openSettings("shortcuts");
        return true;
      case "open-settings":
        openSettings();
        return true;
      case "open-mcp-settings":
        openSettings("mcp");
        return true;
      case "personalization-settings":
        openSettings("personalization");
        return true;
      case "toggle-sidebar":
        setSidebarCollapsed((collapsed) => !collapsed);
        closeFloatingMenus();
        return true;
      case "toggle-side-panel":
      case "toggle-browser-panel":
        setDetailPanelOpen((open) => !open);
        return true;
      case "next-chat":
      case "next-recent-chat":
        return selectAdjacentSession(1);
      case "previous-chat":
      case "previous-recent-chat":
        return selectAdjacentSession(-1);
      case "search-chats":
        closeFloatingMenus();
        setSessionSearchOpen(true);
        return true;
      case "open-folder":
        void addProjectDirectory();
        return true;
      case "copy-working-directory":
        copyToClipboard(selectedSession?.cwd || cwd);
        return true;
      case "copy-conversation-path": {
        const sourcePath = selectedSession?.sourcePath;
        if (!sourcePath) return false;
        copyToClipboard(sourcePath);
        return true;
      }
      case "copy-deeplink":
      case "copy-session-id":
        if (!selectedSession) return false;
        copyToClipboard(selectedSession.id);
        return true;
      case "rename-chat":
        if (!selectedSession) return false;
        setRenameSessionTarget(selectedSession);
        return true;
      case "close":
        if (settingsOpen) {
          setSettingsOpen(false);
          return true;
        }
        closeFloatingMenus();
        return true;
      case "open-model-picker":
        setProviderMenuOpen(true);
        setProjectMenuOpen(false);
        setModeMenuOpen(false);
        setBranchMenuOpen(false);
        setPermissionMenuOpen(false);
        return true;
      case "decline-request":
        closeFloatingMenus();
        return true;
      default:
        return false;
    }
  }

  function selectSession(session: LocalSession) {
    setSelectedSession(session);
    setMessages([]);
    setLiveActivity(null);
    pendingTranscriptHydrationKeyRef.current = null;
    setPendingTranscriptHydrationKey(null);
    setAttachments([]);
    setProvider(session.provider);
    if (session.cwd) setCwd(session.cwd);
    setDetailPanelOpen(false);
    setSidebarMenuOpen(false);
    setSessionSearchOpen(false);
    setSessionMenu(null);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
    if (session.unread) {
      unreadSessionKeysRef.current.delete(sessionKey(session));
      void updateLocalSessionState(session, { unread: false });
    }
  }

  function startNewChat() {
    setSelectedSession(null);
    setMessages([]);
    setLiveActivity(null);
    pendingTranscriptHydrationKeyRef.current = null;
    setPendingTranscriptHydrationKey(null);
    setPrompt("");
    setAttachments([]);
    setSidebarMenuOpen(false);
    setSessionSearchOpen(false);
    setSessionMenu(null);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
  }

  function applySessionList(nextSessions: LocalSession[]) {
    setSessions(nextSessions);
    setSelectedSession((current) => {
      if (!current) return current;
      return nextSessions.find((session) => sameSession(session, current)) ?? current;
    });
  }

  async function updateLocalSessionState(session: LocalSession, patch: SessionStatePatch) {
    const updateSessionState = window.codingx?.updateSessionState;

    // Optimistic update: apply patch to local state immediately so the UI feels instant.
    const optimisticPatch: Partial<LocalSession> = { ...patch };
    if ("pinned" in patch) {
      optimisticPatch.pinned = patch.pinned;
      optimisticPatch.pinnedAt = patch.pinned ? Date.now() : undefined;
    }
    setSessions((current) => current.map((item) => (sameSession(item, session) ? { ...item, ...optimisticPatch } : item)));
    setSelectedSession((current) => (current && sameSession(current, session) ? { ...current, ...optimisticPatch } : current));

    if (typeof patch.name === "string") {
      const nextTitle = patch.name;
      transcriptCacheRef.current.delete(sessionKey(session));
      setSelectedTranscript((current) => (current?.id === session.id && current.provider === session.provider ? { ...current, title: nextTitle } : current));
    }

    if (!updateSessionState) return;

    // Persist to disk in background; no need to block the UI on a full re-scan.
    const nextSessions = await updateSessionState(session.id, session.provider, patch);
    applySessionList(nextSessions);
  }

  async function updateSessionStateById(providerId: ProviderId, sessionId: string, patch: SessionStatePatch) {
    const updateSessionState = window.codingx?.updateSessionState;
    if (!updateSessionState) return;

    const nextSessions = await updateSessionState(sessionId, providerId, patch);
    applySessionList(nextSessions);
  }

  async function resolveCompletedSession(providerId: ProviderId, sessionId: string, promptText = "", completedAt = Date.now()): Promise<CompletedSessionResolution> {
    const scanLocalSessions = window.codingx?.scanLocalSessions;
    if (!scanLocalSessions) return { session: null, sessions };

    let nextSessions = sessions;
    for (let attempt = 0; attempt < COMPLETED_SESSION_SCAN_ATTEMPTS; attempt += 1) {
      nextSessions = await scanLocalSessions({ limit: 50 });
      const completedSession = findCompletedSession(nextSessions, providerId, sessionId, promptText, completedAt);
      if (completedSession) return { session: completedSession, sessions: nextSessions };
      await wait(COMPLETED_SESSION_SCAN_DELAY_MS);
    }

    return { session: null, sessions: nextSessions };
  }

  function placeSessionMenu(session: LocalSession, x: number, y: number) {
    setSessionMenu({
      session,
      x: Math.max(8, Math.min(x, window.innerWidth - 230)),
      y: Math.max(8, Math.min(y, window.innerHeight - 360))
    });
    setSidebarMenuOpen(false);
    setSessionSearchOpen(false);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
  }

  function openSessionMenu(session: LocalSession, event: ReactMouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    placeSessionMenu(session, event.clientX || rect.left + 8, event.clientY || rect.bottom + 8);
  }

  function openSessionMenuFromButton(session: LocalSession, event: ReactMouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    placeSessionMenu(session, rect.left, rect.bottom + 6);
  }

  function selectProject(project: ProjectInfo) {
    setCwd(project.path);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
  }

  async function addProjectDirectory() {
    const result = await window.codingx?.addProjectDirectory?.();
    if (!result) return;

    setProjects(result.projects);
    if (result.selectedPath) {
      setCwd(result.selectedPath);
      setProjectMenuOpen(false);
      setModeMenuOpen(false);
      setBranchMenuOpen(false);
      setProviderMenuOpen(false);
      setPermissionMenuOpen(false);
    }
  }

  function addComposerAttachments(nextAttachments: ChatAttachment[]) {
    if (nextAttachments.length === 0) return;

    setAttachments((current) => {
      const existingKeys = new Set(current.map(attachmentKey));
      return [...current, ...nextAttachments.filter((attachment) => !existingKeys.has(attachmentKey(attachment)))];
    });
  }

  async function attachFilesFromDialog() {
    const selectedAttachments = await window.codingx?.selectAttachments?.();
    addComposerAttachments(selectedAttachments ?? []);
  }

  function removeAttachment(attachmentId: string) {
    setAttachments((current) => current.filter((attachment) => attachment.id !== attachmentId));
  }

  async function pasteAttachments(event: ReactClipboardEvent<HTMLTextAreaElement>) {
    const clipboardFiles = Array.from(event.clipboardData.files ?? []);
    if (clipboardFiles.length === 0) return;

    event.preventDefault();
    const directAttachments: ChatAttachment[] = [];
    const payloads: ClipboardAttachmentPayload[] = [];

    for (const file of clipboardFiles) {
      const filePath = window.codingx?.pathForFile?.(file) || "";
      if (filePath) {
        directAttachments.push({
          id: crypto.randomUUID(),
          name: file.name || fallbackClipboardFileName(file.type),
          path: filePath,
          kind: isImageType(file.type) ? "image" : "file",
          mediaType: file.type || undefined,
          size: file.size,
          source: "clipboard"
        });
        continue;
      }

      payloads.push({
        name: file.name || fallbackClipboardFileName(file.type),
        mediaType: file.type || undefined,
        dataBase64: await fileToBase64(file)
      });
    }

    const savedAttachments = payloads.length > 0 ? await window.codingx?.saveClipboardAttachments?.(payloads) : [];
    addComposerAttachments([...directAttachments, ...(savedAttachments ?? [])]);
  }

  function applySelectedBranchState(branch: BranchInfo | null) {
    const nextName = branch?.name || "master";
    setBranchName(nextName);
    setBranchRef(branch?.ref || nextName);
    setBranchMode(branch?.mode || "clean");
  }

  function selectBranch(branch: BranchInfo) {
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
    applySelectedBranchState(branch);
  }

  async function createBranch() {
    const nextBranchName = window.prompt("创建并检出新分支");
    const cleanBranchName = nextBranchName?.trim();
    if (!cleanBranchName) return;

    const createProjectBranch = window.codingx?.createBranch;
    if (!createProjectBranch) {
      setBranchName(cleanBranchName);
      setBranches((current) => [...current.map((branch) => ({ ...branch, current: false })), { name: cleanBranchName, current: true }]);
      setBranchMenuOpen(false);
      return;
    }

    setBranchesLoading(true);
    try {
      const projectBranches = await createProjectBranch(cwd, cleanBranchName);
      setBranches(projectBranches);
      setBranchName(projectBranches.find((branch) => branch.current)?.name || cleanBranchName);
      setBranchMenuOpen(false);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    } finally {
      setBranchesLoading(false);
    }
  }

  if (settingsOpen) {
    return (
      <main className="codex-shell settings-only-shell">
        <SettingsView
          activeSection={settingsSection}
          openTargetApp={openTargetApp}
          settings={agentSettings}
          onBack={() => setSettingsOpen(false)}
          onSectionChange={setSettingsSection}
          onSettingsChange={(nextSettings) => setAgentSettings(normalizeRendererSettings(nextSettings))}
        />
      </main>
    );
  }

  function applyChunk(chunk: ChatChunk) {
    const chunkKey = `${chunk.provider}:${chunk.sessionId}`;
    if (!foregroundChunkSessionRef.current && isRunningRef.current) {
      foregroundChunkSessionRef.current = { id: chunk.sessionId, provider: chunk.provider };
    }

    const selected = selectedSessionRef.current;
    const foreground = foregroundChunkSessionRef.current;
    const isVisibleSession =
      (selected?.id === chunk.sessionId && selected.provider === chunk.provider) ||
      (foreground?.id === chunk.sessionId && foreground.provider === chunk.provider);

    if (chunk.kind === "done") {
      runningSessionKeysRef.current.delete(chunkKey);
      completedSessionKeysRef.current.add(chunkKey);
      if (isVisibleSession) {
        unreadSessionKeysRef.current.delete(chunkKey);
      } else {
        unreadSessionKeysRef.current.add(chunkKey);
      }
      void updateSessionStateById(chunk.provider, chunk.sessionId, { running: false, ...(isVisibleSession ? {} : { unread: true }) });
      if (foreground?.id === chunk.sessionId && foreground.provider === chunk.provider) {
        foregroundChunkSessionRef.current = null;
      }
      setLiveActivity(null);
      setMessages((current) =>
        current.map((message) => (message.status === "streaming" ? { ...message, status: "complete" } : message))
      );
      return;
    }

    if (completedSessionKeysRef.current.has(chunkKey)) return;

    if (!runningSessionKeysRef.current.has(chunkKey) || (!isVisibleSession && !unreadSessionKeysRef.current.has(chunkKey))) {
      runningSessionKeysRef.current.add(chunkKey);
      if (!isVisibleSession) {
        unreadSessionKeysRef.current.add(chunkKey);
      }
      void updateSessionStateById(chunk.provider, chunk.sessionId, { running: true, ...(isVisibleSession ? {} : { unread: true }) });
    }

    if (chunk.kind === "status") {
      if (!isNoisyLiveStatus(chunk.text)) {
        setLiveActivity((current) => current ?? createLiveActivity("thinking", "正在思考"));
      }
      return;
    }

    if (chunk.kind === "tool") {
      liveToolCountRef.current += 1;
      const detail = summarizeLiveDetail(chunk.text);
      setLiveActivity((current) => {
        const now = Date.now();
        const details = detail ? [...(current?.details ?? []), detail].slice(-3) : current?.details ?? [];
        return {
          phase: "tool",
          text: `已运行 ${liveToolCountRef.current} 条命令`,
          startedAt: current?.startedAt ?? now,
          updatedAt: now,
          details
        };
      });
      return;
    }

    if (!chunk.text) return;
    const text = chunk.text;
    setLiveActivity(null);

    setMessages((current) => {
      const role = chunk.kind === "assistant" ? "assistant" : "system";
      const last = current[current.length - 1];

      if (chunk.kind === "assistant" && last?.role === "assistant" && last.status === "streaming" && last.provider === chunk.provider) {
        return current.map((message, index) =>
          index === current.length - 1 ? { ...message, content: `${message.content}${text}` } : message
        );
      }

      return [
        ...current,
        {
          id: `${chunk.sessionId}-${Date.now()}-${current.length}`,
          provider: chunk.provider,
          role,
          content: text,
          timestamp: Date.now(),
          status: chunk.kind === "assistant" ? "streaming" : chunk.kind === "error" ? "error" : "complete"
        }
      ];
    });
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = prompt.trim();
    const submittedAttachments = attachments;
    if ((!text && submittedAttachments.length === 0) || isRunning) return;
    const activeSessionAtSubmit = selectedSession;
    const activeSessionKeyAtSubmit = activeSessionAtSubmit ? sessionKey(activeSessionAtSubmit) : null;

    setPrompt("");
    setAttachments([]);
    setIsRunning(true);
    isRunningRef.current = true;
    foregroundChunkSessionRef.current = activeSessionAtSubmit ? { id: activeSessionAtSubmit.id, provider: activeSessionAtSubmit.provider } : null;
    completedSessionKeysRef.current.clear();
    if (activeSessionAtSubmit) {
      runningSessionKeysRef.current.add(activeSessionKeyAtSubmit!);
      unreadSessionKeysRef.current.delete(activeSessionKeyAtSubmit!);
      await updateLocalSessionState(activeSessionAtSubmit, { running: true, unread: false });
    }
    liveToolCountRef.current = 0;
    setLiveActivity(createLiveActivity("thinking", "正在思考"));
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
    setMessages((current) => [
      ...current,
      {
        id: `user-${Date.now()}`,
        provider,
        role: "user",
        content: formatUserMessageContent(text, submittedAttachments),
        timestamp: Date.now(),
        status: "complete"
      }
    ]);

    try {
      if (!window.codingx) {
        throw new Error("Electron preload is unavailable. Restart the desktop app to use agents.");
      }

      const result = await window.codingx.chat({
        provider,
        prompt: text,
        attachments: submittedAttachments,
        cwd,
        launchProfileId: selectedLaunchProfile?.id,
        model: requestModel(provider, codexModel, claudeModel),
        effort,
        permissionMode,
        runMode,
        branch: branchRef,
        branchMode,
        sessionId: activeSessionAtSubmit?.id
      });
      const resolved = await resolveCompletedSession(result.provider, result.sessionId, text, Date.now());
      applySessionList(resolved.sessions);
      if (resolved.session) {
        const completedSessionKey = sessionKey(resolved.session);
        runningSessionKeysRef.current.delete(completedSessionKey);
        unreadSessionKeysRef.current.delete(completedSessionKey);
        transcriptCacheRef.current.delete(completedSessionKey);
        pendingTranscriptHydrationKeyRef.current = completedSessionKey;
        setPendingTranscriptHydrationKey(completedSessionKey);
        setSelectedSession(resolved.session);
        await updateLocalSessionState(resolved.session, { running: false, unread: false });
      }
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: `error-${Date.now()}`,
          provider,
          role: "system",
          content: error instanceof Error ? error.message : String(error),
          timestamp: Date.now(),
          status: "error"
        }
      ]);
      setAttachments(submittedAttachments);
    } finally {
      if (activeSessionAtSubmit) {
        runningSessionKeysRef.current.delete(activeSessionKeyAtSubmit!);
        await updateLocalSessionState(activeSessionAtSubmit, { running: false });
      }
      foregroundChunkSessionRef.current = null;
      isRunningRef.current = false;
      setLiveActivity(null);
      setIsRunning(false);
    }
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setSidebarResizing(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(startWidth + moveEvent.clientX - startX));
    };

    const stopResize = () => {
      setSidebarResizing(false);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResize);
      window.removeEventListener("pointercancel", stopResize);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResize);
    window.addEventListener("pointercancel", stopResize);
  }

  return (
    <main className={`codex-shell ${sidebarResizing ? "resizing-sidebar" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      {sidebarCollapsed ? (
        <CollapsedSidebarControls
          onNewChat={startNewChat}
          onSidebarExpand={() => {
            setSidebarCollapsed(false);
            closeFloatingMenus();
          }}
        />
      ) : (
        <Sidebar
          activeSessionKey={selectedSession ? sessionKey(selectedSession) : null}
          sessions={sessions}
          sessionsLoading={sessionsLoading}
          sessionSearchOpen={sessionSearchOpen}
          sidebarResizing={sidebarResizing}
          sidebarMenuOpen={sidebarMenuOpen}
          sidebarWidth={sidebarWidth}
          onConversationSelect={selectSession}
          onSessionMenuOpen={openSessionMenu}
          onSessionPatch={(session, patch) => void updateLocalSessionState(session, patch)}
          onNewChat={startNewChat}
          onOpenSettings={openSettings}
          onSessionSearchOpen={(open) => {
            setSessionSearchOpen(open);
            setSidebarMenuOpen(false);
            setSessionMenu(null);
            setProjectMenuOpen(false);
            setModeMenuOpen(false);
            setBranchMenuOpen(false);
            setProviderMenuOpen(false);
            setPermissionMenuOpen(false);
          }}
          onSidebarCollapse={() => {
            setSidebarCollapsed(true);
            closeFloatingMenus();
          }}
          onSidebarResizeStart={startSidebarResize}
          onSidebarMenuOpen={() => {
            setSidebarMenuOpen(!sidebarMenuOpen);
            setSessionMenu(null);
            setProjectMenuOpen(false);
            setModeMenuOpen(false);
            setBranchMenuOpen(false);
            setProviderMenuOpen(false);
            setPermissionMenuOpen(false);
          }}
          onSidebarWidthDelta={(delta) => setSidebarWidth((width) => clampSidebarWidth(width + delta))}
          onSidebarWidthSet={(width) => setSidebarWidth(clampSidebarWidth(width))}
        />
      )}

      <section className="workspace">
        <TopBar
          detailsOpen={detailPanelOpen}
          openTargetApp={openTargetApp}
          projectPath={cwd}
          sidebarCollapsed={sidebarCollapsed}
          onDetailsToggle={() => setDetailPanelOpen((open) => !open)}
          onOpenTargetSelect={selectOpenTargetApp}
          onSidebarToggle={() => {
            setSidebarCollapsed((collapsed) => !collapsed);
            closeFloatingMenus();
          }}
        />

        <div className="chat-stage">
            {selectedSession ? (
              <ChatDetailView
                activeProvider={activeProvider}
                branchMenuOpen={branchMenuOpen}
                branchName={branchName}
                branchRef={branchRef}
                branchMode={branchMode}
                branches={branches}
                branchesLoading={branchesLoading}
                claudeFast={claudeFast}
                launchProfiles={launchProfiles}
                claudeModel={claudeModel}
                codexModel={codexModel}
                codexSpeed={codexSpeed}
                effort={effort}
                isRunning={isRunning}
                modeMenuOpen={modeMenuOpen}
                permissionMenuOpen={permissionMenuOpen}
                permissionMode={permissionMode}
                runMode={runMode}
                onAddProjectDirectory={addProjectDirectory}
                onCreateBranch={createBranch}
                onProviderChange={setProvider}
                onSelectBranch={selectBranch}
                onSelectProject={selectProject}
                projectName={compactCwd}
                projectPath={cwd}
                projectMenuOpen={projectMenuOpen}
                projects={projectOptions}
                prompt={prompt}
                attachments={attachments}
                provider={provider}
                providerMenuOpen={providerMenuOpen}
                selectedLaunchProfiles={selectedLaunchProfiles}
                setBranchMenuOpen={(open) => {
                  setBranchMenuOpen(open);
                  setProjectMenuOpen(false);
                  setModeMenuOpen(false);
                  setProviderMenuOpen(false);
                  setPermissionMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setSessionMenu(null);
                }}
                setClaudeFast={setClaudeFast}
                setSelectedLaunchProfile={(providerId, profileId) => setSelectedLaunchProfiles((current) => ({ ...current, [providerId]: profileId }))}
                setClaudeModel={setClaudeModel}
                setCodexModel={setCodexModel}
                setCodexSpeed={setCodexSpeed}
                setEffort={setEffort}
                setModeMenuOpen={(open) => {
                  setModeMenuOpen(open);
                  setProjectMenuOpen(false);
                  setBranchMenuOpen(false);
                  setProviderMenuOpen(false);
                  setPermissionMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setSessionMenu(null);
                }}
                setProjectMenuOpen={(open) => {
                  setProjectMenuOpen(open);
                  setModeMenuOpen(false);
                  setBranchMenuOpen(false);
                  setProviderMenuOpen(false);
                  setPermissionMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setSessionMenu(null);
                }}
                setProviderMenuOpen={(open) => {
                  setProviderMenuOpen(open);
                  setProjectMenuOpen(false);
                  setModeMenuOpen(false);
                  setBranchMenuOpen(false);
                  setPermissionMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setSessionMenu(null);
                }}
                setPermissionMenuOpen={(open) => {
                  setPermissionMenuOpen(open);
                  setProjectMenuOpen(false);
                  setModeMenuOpen(false);
                  setBranchMenuOpen(false);
                  setProviderMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setSessionMenu(null);
                }}
                setPermissionMode={setPermissionMode}
                setRunMode={setRunMode}
                setPrompt={setPrompt}
                onAttachFiles={attachFilesFromDialog}
                onPasteAttachments={pasteAttachments}
                onRemoveAttachment={removeAttachment}
                submit={submit}
                title={sessionTitle(selectedSession)}
                detailPanelOpen={detailPanelOpen}
                transcript={selectedTranscript}
                transcriptLoading={transcriptLoading}
                liveActivity={liveActivity}
                liveMessages={messages}
                openTargetApp={openTargetApp}
                selectedSession={selectedSession}
                onOpenFile={(file) => openPath({ ...file, cwd: selectedTranscript?.cwd || selectedSession.cwd || cwd })}
                onSessionMenuOpen={openSessionMenuFromButton}
              />
            ) : messages.length === 0 ? (
              <div className="empty-center">
                <h1>要在 {compactCwd} 中构建什么?</h1>
                <Composer
                  activeProvider={activeProvider}
                  branchMenuOpen={branchMenuOpen}
                  branchName={branchName}
                  branchRef={branchRef}
                  branchMode={branchMode}
                  branches={branches}
                  branchesLoading={branchesLoading}
                  claudeFast={claudeFast}
                  launchProfiles={launchProfiles}
                  claudeModel={claudeModel}
                  codexModel={codexModel}
                  codexSpeed={codexSpeed}
                  effort={effort}
                  isRunning={isRunning}
                  modeMenuOpen={modeMenuOpen}
                  permissionMenuOpen={permissionMenuOpen}
                  permissionMode={permissionMode}
                  runMode={runMode}
                  onAddProjectDirectory={addProjectDirectory}
                  onCreateBranch={createBranch}
                  onProviderChange={setProvider}
                  onSelectBranch={selectBranch}
                  onSelectProject={selectProject}
                  projectName={compactCwd}
                  projectPath={cwd}
                  projectMenuOpen={projectMenuOpen}
                  projects={projectOptions}
                  prompt={prompt}
                  attachments={attachments}
                  provider={provider}
                  providerMenuOpen={providerMenuOpen}
                  selectedLaunchProfiles={selectedLaunchProfiles}
                  setBranchMenuOpen={(open) => {
                    setBranchMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setClaudeFast={setClaudeFast}
                  setSelectedLaunchProfile={(providerId, profileId) => setSelectedLaunchProfiles((current) => ({ ...current, [providerId]: profileId }))}
                  setClaudeModel={setClaudeModel}
                  setCodexModel={setCodexModel}
                  setCodexSpeed={setCodexSpeed}
                  setEffort={setEffort}
                  setModeMenuOpen={(open) => {
                    setModeMenuOpen(open);
                    setProjectMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setProjectMenuOpen={(open) => {
                    setProjectMenuOpen(open);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setProviderMenuOpen={(open) => {
                    setProviderMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setPermissionMenuOpen={(open) => {
                    setPermissionMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setPermissionMode={setPermissionMode}
                  setRunMode={setRunMode}
                  setPrompt={setPrompt}
                  onAttachFiles={attachFilesFromDialog}
                  onPasteAttachments={pasteAttachments}
                  onRemoveAttachment={removeAttachment}
                  submit={submit}
                />
              </div>
            ) : (
              <div className="conversation-layout">
                <div ref={transcriptRef} className="transcript">
                  <LiveMessageStack messages={messages} onOpenFile={(file) => openPath({ ...file, cwd })} openTargetApp={openTargetApp} />
                  {liveActivity ? <LiveRunActivity activity={liveActivity} /> : null}
                </div>
                <Composer
                  activeProvider={activeProvider}
                  branchMenuOpen={branchMenuOpen}
                  branchName={branchName}
                  branchRef={branchRef}
                  branchMode={branchMode}
                  branches={branches}
                  branchesLoading={branchesLoading}
                  claudeFast={claudeFast}
                  launchProfiles={launchProfiles}
                  claudeModel={claudeModel}
                  codexModel={codexModel}
                  codexSpeed={codexSpeed}
                  effort={effort}
                  isRunning={isRunning}
                  modeMenuOpen={modeMenuOpen}
                  permissionMenuOpen={permissionMenuOpen}
                  permissionMode={permissionMode}
                  runMode={runMode}
                  onAddProjectDirectory={addProjectDirectory}
                  onCreateBranch={createBranch}
                  onProviderChange={setProvider}
                  onSelectBranch={selectBranch}
                  onSelectProject={selectProject}
                  projectName={compactCwd}
                  projectPath={cwd}
                  projectMenuOpen={projectMenuOpen}
                  projects={projectOptions}
                  prompt={prompt}
                  attachments={attachments}
                  provider={provider}
                  providerMenuOpen={providerMenuOpen}
                  selectedLaunchProfiles={selectedLaunchProfiles}
                  setBranchMenuOpen={(open) => {
                    setBranchMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setClaudeFast={setClaudeFast}
                  setSelectedLaunchProfile={(providerId, profileId) => setSelectedLaunchProfiles((current) => ({ ...current, [providerId]: profileId }))}
                  setClaudeModel={setClaudeModel}
                  setCodexModel={setCodexModel}
                  setCodexSpeed={setCodexSpeed}
                  setEffort={setEffort}
                  setModeMenuOpen={(open) => {
                    setModeMenuOpen(open);
                    setProjectMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setProjectMenuOpen={(open) => {
                    setProjectMenuOpen(open);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setProviderMenuOpen={(open) => {
                    setProviderMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setPermissionMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setPermissionMenuOpen={(open) => {
                    setPermissionMenuOpen(open);
                    setProjectMenuOpen(false);
                    setModeMenuOpen(false);
                    setBranchMenuOpen(false);
                    setProviderMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setSessionMenu(null);
                  }}
                  setPermissionMode={setPermissionMode}
                  setRunMode={setRunMode}
                  setPrompt={setPrompt}
                  onAttachFiles={attachFilesFromDialog}
                  onPasteAttachments={pasteAttachments}
                  onRemoveAttachment={removeAttachment}
                  submit={submit}
                />
              </div>
            )}
        </div>
      </section>
      {sessionMenu ? (
        <SessionContextMenu
          anchor={{ ...sessionMenu, session: sessions.find((session) => sameSession(session, sessionMenu.session)) ?? sessionMenu.session }}
          onClose={() => setSessionMenu(null)}
          onOpenFinder={(session) => {
            setSessionMenu(null);
            void window.codingx?.openSessionInFinder?.(session.id, session.provider, session.cwd);
          }}
          onPatch={(session, patch) => {
            setSessionMenu(null);
            void updateLocalSessionState(session, patch);
          }}
          onRename={(session) => {
            setSessionMenu(null);
            setRenameSessionTarget(session);
          }}
        />
      ) : null}
      {renameSessionTarget ? (
        <RenameSessionDialog
          session={renameSessionTarget}
          onCancel={() => setRenameSessionTarget(null)}
          onSave={(name) => {
            const cleanName = name.trim();
            if (!cleanName) return;
            const target = renameSessionTarget;
            setRenameSessionTarget(null);
            void updateLocalSessionState(target, { name: cleanName });
          }}
        />
      ) : null}
    </main>
  );
}

const Sidebar = memo(function Sidebar({
  activeSessionKey,
  onConversationSelect,
  onSessionMenuOpen,
  onSessionPatch,
  sessions,
  sessionsLoading,
  sessionSearchOpen,
  sidebarResizing,
  sidebarMenuOpen,
  sidebarWidth,
  onOpenSettings,
  onSessionSearchOpen,
  onNewChat,
  onSidebarCollapse,
  onSidebarMenuOpen,
  onSidebarResizeStart,
  onSidebarWidthDelta,
  onSidebarWidthSet
}: {
  activeSessionKey: string | null;
  onConversationSelect: (session: LocalSession) => void;
  onSessionMenuOpen: (session: LocalSession, event: ReactMouseEvent<HTMLElement>) => void;
  onSessionPatch: (session: LocalSession, patch: SessionStatePatch) => void;
  sessions: LocalSession[];
  sessionsLoading: boolean;
  sessionSearchOpen: boolean;
  sidebarResizing: boolean;
  sidebarMenuOpen: boolean;
  sidebarWidth: number;
  onNewChat: () => void;
  onOpenSettings: () => void;
  onSessionSearchOpen: (open: boolean) => void;
  onSidebarCollapse: () => void;
  onSidebarMenuOpen: () => void;
  onSidebarResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onSidebarWidthDelta: (delta: number) => void;
  onSidebarWidthSet: (width: number) => void;
}) {
  const [visibleSessionCount, setVisibleSessionCount] = useState(10);
  const [activeSubmenu, setActiveSubmenu] = useState<SidebarSubmenu>(null);
  const [organizeMode, setOrganizeMode] = useState<SidebarOrganizeMode>("time");
  const [sortMode, setSortMode] = useState<SidebarSortMode>("updatedAt");
  const [archivedSessionKeys, setArchivedSessionKeys] = useState<Set<string>>(() => new Set());
  const availableSessions = useMemo(
    () => sessions.filter((session) => !session.archived && !archivedSessionKeys.has(sessionKey(session))),
    [archivedSessionKeys, sessions]
  );
  const pinnedSessions = useMemo(
    () =>
      availableSessions
        .filter((session) => session.pinned)
        .sort((left, right) => (right.pinnedAt ?? 0) - (left.pinnedAt ?? 0) || compareSessionsByTime(left, right, sortMode)),
    [availableSessions, sortMode]
  );
  const sortedSessions = useMemo(
    () => organizeSessions(availableSessions.filter((session) => !session.pinned), organizeMode, sortMode),
    [availableSessions, organizeMode, sortMode]
  );
  const visibleSessions = sortedSessions.slice(0, visibleSessionCount);
  const hasHiddenSessions = visibleSessionCount < sortedSessions.length;
  const canCollapseSessions = visibleSessionCount > 10;

  useEffect(() => {
    setVisibleSessionCount(10);
  }, [organizeMode, sessions, sortMode]);

  useEffect(() => {
    if (!sidebarMenuOpen) setActiveSubmenu(null);
  }, [sidebarMenuOpen]);

  useEffect(() => {
    if (!sessionSearchOpen) return;

    const closeSearch = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".session-search-popover, .primary-nav-search")) return;
      onSessionSearchOpen(false);
    };

    document.addEventListener("pointerdown", closeSearch, true);
    return () => document.removeEventListener("pointerdown", closeSearch, true);
  }, [onSessionSearchOpen, sessionSearchOpen]);

  return (
    <aside className="codex-sidebar" style={{ width: sidebarWidth, flexBasis: sidebarWidth }}>
      <div className="window-lights">
        <button aria-label="隐藏边栏" className="window-control-button" type="button" onClick={onSidebarCollapse}>
          <PanelLeft size={15} />
        </button>
        <span className="history-arrows">←</span>
        <span className="history-arrows muted">→</span>
      </div>
      <nav className="primary-nav" aria-label="Primary">
        <button type="button" onClick={onNewChat}>
          <Edit3 size={18} />
          新对话
        </button>
        <button className={`primary-nav-search ${sessionSearchOpen ? "open" : ""}`} type="button" onClick={() => onSessionSearchOpen(!sessionSearchOpen)}>
          <Search size={18} />
          搜索
        </button>
        <button type="button">
          <Grid2X2 size={18} />
          插件
        </button>
        <button type="button">
          <Clock3 size={18} />
          自动化
        </button>
      </nav>

      {sessionSearchOpen ? (
        <>
          <div className="session-search-scrim" aria-hidden="true" />
          <SessionSearchPopover
            activeSessionKey={activeSessionKey}
            sessions={sessions.filter((session) => !archivedSessionKeys.has(sessionKey(session)))}
            sessionsLoading={sessionsLoading}
            onClose={() => onSessionSearchOpen(false)}
            onSelect={(session) => {
              onSessionSearchOpen(false);
              onConversationSelect(session);
            }}
          />
        </>
      ) : null}

      <section className="chat-list-block">
        {pinnedSessions.length > 0 ? (
          <>
            <div className="chat-list-heading conversation-group-heading">
              <span>置顶</span>
            </div>
            <div className="conversation-list pinned-list">
              {pinnedSessions.map((item) => (
                <ConversationRow
                  key={`${item.provider}-${item.id}`}
                  active={sessionKey(item) === activeSessionKey}
                  item={item}
                  sortMode={sortMode}
                  onSelect={onConversationSelect}
                  onMenuOpen={onSessionMenuOpen}
                  onPatch={onSessionPatch}
                />
              ))}
            </div>
          </>
        ) : null}
        <div className="chat-list-heading">
          <span>所有对话</span>
          <div>
            <button aria-label="对话整理菜单" className="heading-icon" type="button" onClick={onSidebarMenuOpen}>
              <MoreHorizontal size={16} />
            </button>
            <FolderPlus size={16} />
            <Edit3 size={15} />
          </div>
        </div>
        {sidebarMenuOpen ? (
          <SidebarSortMenu
            activeSubmenu={activeSubmenu}
            organizeMode={organizeMode}
            sortMode={sortMode}
            onArchiveAll={() => {
              setArchivedSessionKeys(new Set(sessions.map(sessionKey)));
              setActiveSubmenu(null);
            }}
            onSelectOrganizeMode={(mode) => {
              setOrganizeMode(mode);
              setActiveSubmenu("organize");
            }}
            onSelectSortMode={(mode) => {
              setSortMode(mode);
              setActiveSubmenu("sort");
            }}
            onSubmenuChange={setActiveSubmenu}
          />
        ) : null}
        <div className="conversation-list">
          {sessionsLoading ? <p className="conversation-empty">加载本地对话...</p> : null}
          {!sessionsLoading && availableSessions.length === 0 ? <p className="conversation-empty">未找到本地对话</p> : null}
          {visibleSessions.map((item) => (
            <ConversationRow
              key={`${item.provider}-${item.id}`}
              active={sessionKey(item) === activeSessionKey}
              item={item}
              sortMode={sortMode}
              onSelect={onConversationSelect}
              onMenuOpen={onSessionMenuOpen}
              onPatch={onSessionPatch}
            />
          ))}
          {!sessionsLoading && hasHiddenSessions ? (
            <button
              className="conversation-list-toggle"
              type="button"
              onClick={() => setVisibleSessionCount((count) => Math.min(count + 10, sortedSessions.length))}
            >
              展开显示
            </button>
          ) : null}
          {!sessionsLoading && !hasHiddenSessions && canCollapseSessions ? (
            <button className="conversation-list-toggle" type="button" onClick={() => setVisibleSessionCount(10)}>
              折叠显示
            </button>
          ) : null}
        </div>
      </section>

      <div className="sidebar-footer">
        <button type="button" onClick={onOpenSettings}>
          <Settings size={18} />
          设置
        </button>
        <Smartphone size={17} />
      </div>
      <div
        aria-label="调整侧边栏宽度"
        aria-orientation="vertical"
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuenow={sidebarWidth}
        className={`sidebar-resize-handle ${sidebarResizing ? "resizing" : ""}`}
        role="separator"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            onSidebarWidthDelta(-12);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            onSidebarWidthDelta(12);
          } else if (event.key === "Home") {
            event.preventDefault();
            onSidebarWidthSet(SIDEBAR_MIN_WIDTH);
          } else if (event.key === "End") {
            event.preventDefault();
            onSidebarWidthSet(SIDEBAR_MAX_WIDTH);
          }
        }}
        onPointerDown={onSidebarResizeStart}
      />
    </aside>
  );
});

function SessionSearchPopover({
  activeSessionKey,
  sessions,
  sessionsLoading,
  onClose,
  onSelect
}: {
  activeSessionKey: string | null;
  sessions: LocalSession[];
  sessionsLoading: boolean;
  onClose: () => void;
  onSelect: (session: LocalSession) => void;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const normalizedQuery = query.trim().toLowerCase();
  const recentSessions = useMemo(() => [...sessions].sort((left, right) => right.updatedAt - left.updatedAt), [sessions]);
  const matchingSessions = useMemo(() => {
    if (!normalizedQuery) return recentSessions.slice(0, 9);
    return recentSessions.filter((session) => sessionMatchesSearch(session, normalizedQuery)).slice(0, 30);
  }, [normalizedQuery, recentSessions]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const selectFirstResult = () => {
    const firstSession = matchingSessions[0];
    if (firstSession) onSelect(firstSession);
  };

  return (
    <div className="session-search-popover" role="dialog" aria-label="搜索对话">
      <label className="session-search-input-wrap">
        <Search size={16} />
        <input
          ref={inputRef}
          aria-label="搜索对话"
          placeholder="搜索对话"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            }
            if (event.metaKey && /^[1-9]$/.test(event.key)) {
              event.preventDefault();
              const indexedSession = matchingSessions[Number(event.key) - 1];
              if (indexedSession) onSelect(indexedSession);
            }
            if (event.key === "Enter") {
              event.preventDefault();
              selectFirstResult();
            }
          }}
        />
      </label>
      <div className="session-search-heading">{normalizedQuery ? "搜索结果" : "近期对话"}</div>
      <div className="session-search-results">
        {sessionsLoading ? <p className="session-search-empty">正在读取本地对话...</p> : null}
        {!sessionsLoading && matchingSessions.length === 0 ? <p className="session-search-empty">{normalizedQuery ? "未找到匹配的对话" : "未找到本地对话"}</p> : null}
        {matchingSessions.map((session, index) => (
          <button
            className={`session-search-row ${sessionKey(session) === activeSessionKey ? "active" : ""} ${index === 0 ? "focused" : ""}`}
            key={`${session.provider}:${session.id}`}
            title={`${sessionTitle(session)} · ${session.cwd}`}
            type="button"
            onClick={() => onSelect(session)}
          >
            <span className="session-search-state" aria-label={sessionStatusText(session)}>
              {session.running ? <span className="conversation-status-spinner" /> : session.unread ? <span className="conversation-unread-dot" /> : <Circle size={13} />}
            </span>
            <span className="session-search-copy">
              <span className="session-search-title">{sessionTitle(session)}</span>
            </span>
            <span className="session-search-project">{sessionProjectName(session)}</span>
            {index < 9 ? <span className="session-search-shortcut">{`⌘${index + 1}`}</span> : <span />}
          </button>
        ))}
      </div>
    </div>
  );
}

function CollapsedSidebarControls({ onNewChat, onSidebarExpand }: { onNewChat: () => void; onSidebarExpand: () => void }) {
  const expandSidebar = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onSidebarExpand();
  };

  return (
    <div className="collapsed-sidebar-controls" aria-label="窗口导航">
      <button aria-label="显示边栏" className="window-control-button" type="button" onClick={expandSidebar}>
        <PanelLeft size={16} />
      </button>
      <button aria-label="返回" className="history-control" type="button" disabled>
        ←
      </button>
      <button aria-label="前进" className="history-control muted" type="button" disabled>
        →
      </button>
      <button aria-label="新对话" className="window-control-button" type="button" onClick={onNewChat}>
        <Edit3 size={16} />
      </button>
    </div>
  );
}

function ConversationRow({
  active,
  item,
  sortMode,
  onSelect,
  onMenuOpen,
  onPatch
}: {
  active: boolean;
  item: LocalSession;
  sortMode: SidebarSortMode;
  onSelect: (session: LocalSession) => void;
  onMenuOpen: (session: LocalSession, event: ReactMouseEvent<HTMLElement>) => void;
  onPatch: (session: LocalSession, patch: SessionStatePatch) => void;
}) {
  return (
    <div
      className={`conversation-row ${active ? "selected" : ""} ${item.pinned ? "pinned" : ""} ${item.running ? "running" : ""}`}
      title={`${item.provider}: ${item.cwd || item.id}`}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onContextMenu={(event) => onMenuOpen(item, event)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(item);
        }
      }}
    >
      <button
        aria-label={item.pinned ? "取消置顶" : "置顶"}
        className="conversation-pin-button"
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onPatch(item, { pinned: !item.pinned });
        }}
      >
        <Pin size={15} />
      </button>
      <span className="conversation-title">{sessionTitle(item)}</span>
      <span className="conversation-spacer" />
      {item.running ? (
        <span className="conversation-status-spinner" aria-label="运行中" />
      ) : item.unread ? (
        <span className="conversation-unread-dot" aria-label="未读" />
      ) : (
        <>
          <CornerUpRight className="conversation-turn-icon" size={14} />
          <span className="conversation-time">{formatRelativeTime(sessionSortValue(item, sortMode))}</span>
        </>
      )}
      <button
        aria-label="会话操作"
        className="conversation-row-menu"
        type="button"
        onClick={(event) => onMenuOpen(item, event)}
      >
        <MoreHorizontal size={15} />
      </button>
    </div>
  );
}

function SidebarSortMenu({
  activeSubmenu,
  organizeMode,
  sortMode,
  onArchiveAll,
  onSelectOrganizeMode,
  onSelectSortMode,
  onSubmenuChange
}: {
  activeSubmenu: SidebarSubmenu;
  organizeMode: SidebarOrganizeMode;
  sortMode: SidebarSortMode;
  onArchiveAll: () => void;
  onSelectOrganizeMode: (mode: SidebarOrganizeMode) => void;
  onSelectSortMode: (mode: SidebarSortMode) => void;
  onSubmenuChange: (submenu: SidebarSubmenu) => void;
}) {
  return (
    <div className="sidebar-popover sort-menu">
      <button type="button" onClick={onArchiveAll} onMouseEnter={() => onSubmenuChange(null)}>
        <Archive size={16} />
        归档所有聊天
      </button>
      <button
        className={activeSubmenu === "organize" ? "hovered" : ""}
        type="button"
        onClick={() => onSubmenuChange("organize")}
        onMouseEnter={() => onSubmenuChange("organize")}
      >
        <Folder size={16} />
        整理侧边栏
        <ChevronRight size={15} />
      </button>
      <button
        className={activeSubmenu === "sort" ? "hovered" : ""}
        type="button"
        onClick={() => onSubmenuChange("sort")}
        onMouseEnter={() => onSubmenuChange("sort")}
      >
        <Clock3 size={16} />
        排序条件
        <ChevronRight size={15} />
      </button>
      {activeSubmenu === "organize" ? (
        <div className="sidebar-submenu organize-submenu">
          <button type="button" onClick={() => onSelectOrganizeMode("project")}>
            <Folder size={16} />
            按项目
            {organizeMode === "project" ? <Check size={16} /> : null}
          </button>
          <button type="button" onClick={() => onSelectOrganizeMode("recentProject")}>
            <Folder size={16} />
            近期项目
            {organizeMode === "recentProject" ? <Check size={16} /> : null}
          </button>
          <button type="button" onClick={() => onSelectOrganizeMode("time")}>
            <Clock3 size={16} />
            按时间顺序
            {organizeMode === "time" ? <Check size={16} /> : null}
          </button>
        </div>
      ) : null}
      {activeSubmenu === "sort" ? (
        <div className="sidebar-submenu sort-submenu">
          <button type="button" onClick={() => onSelectSortMode("createdAt")}>
            <Clock3 size={16} />
            创建时间
            {sortMode === "createdAt" ? <Check size={16} /> : null}
          </button>
          <button type="button" onClick={() => onSelectSortMode("updatedAt")}>
            <Edit3 size={16} />
            更新时间
            {sortMode === "updatedAt" ? <Check size={16} /> : null}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SessionContextMenu({
  anchor,
  onClose,
  onOpenFinder,
  onPatch,
  onRename
}: {
  anchor: SessionMenuAnchor;
  onClose: () => void;
  onOpenFinder: (session: LocalSession) => void;
  onPatch: (session: LocalSession, patch: SessionStatePatch) => void;
  onRename: (session: LocalSession) => void;
}) {
  const session = anchor.session;
  return (
    <div className="sidebar-popover session-context-menu" style={{ left: anchor.x, top: anchor.y }}>
      <button type="button" onClick={() => onPatch(session, { pinned: !session.pinned })}>
        <Pin size={16} />
        {session.pinned ? "取消置顶" : "置顶对话"}
        <small>⌥⌘P</small>
      </button>
      <button type="button" onClick={() => onRename(session)}>
        <Edit3 size={16} />
        重命名对话
        <small>⌥⌘R</small>
      </button>
      <button type="button" onClick={() => onPatch(session, { archived: true })}>
        <Archive size={16} />
        归档对话
        <small>⇧⌘A</small>
      </button>
      <button type="button" onClick={() => onPatch(session, { unread: !session.unread })}>
        <Circle size={16} />
        {session.unread ? "标记为已读" : "标记为未读"}
      </button>
      <div className="menu-divider" />
      <button type="button" onClick={() => onOpenFinder(session)}>
        <Folder size={16} />
        在“访达”中打开
      </button>
      <button type="button" onClick={() => {
        copyToClipboard(session.cwd || "");
        onClose();
      }}>
        <Folder size={16} />
        复制工作目录
        <small>⇧⌘C</small>
      </button>
      <button type="button" onClick={() => {
        copyToClipboard(session.id);
        onClose();
      }}>
        <Command size={16} />
        复制会话 ID
        <small>⌥⌘C</small>
      </button>
      <button type="button" disabled>
        <Archive size={16} />
        复制深度链接
        <small>⌥⌘L</small>
      </button>
      <div className="menu-divider" />
      <button type="button" disabled>
        <CornerUpRight size={16} />
        派生到本地
      </button>
      <button type="button" disabled>
        <CornerUpRight size={16} />
        派生到新工作树
      </button>
      <button type="button" disabled>
        <PanelLeft size={16} />
        在新窗口中打开
      </button>
    </div>
  );
}

function RenameSessionDialog({
  session,
  onCancel,
  onSave
}: {
  session: LocalSession;
  onCancel: () => void;
  onSave: (name: string) => void;
}) {
  const [value, setValue] = useState(sessionTitle(session));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [session.id, session.provider]);

  return (
    <div
      className="rename-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <form
        className="rename-dialog"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(value);
        }}
      >
        <button aria-label="关闭" className="rename-dialog-close" type="button" onClick={onCancel}>
          ×
        </button>
        <h2>重命名对话</h2>
        <p>保持简短且易于识别</p>
        <input ref={inputRef} value={value} onChange={(event) => setValue(event.target.value)} />
        <div className="rename-dialog-actions">
          <button type="button" onClick={onCancel}>取消</button>
          <button type="submit">保存</button>
        </div>
      </form>
    </div>
  );
}

const TopBar = memo(function TopBar({
  detailsOpen,
  onDetailsToggle,
  onOpenTargetSelect,
  openTargetApp,
  projectPath,
  onSidebarToggle,
  sidebarCollapsed
}: {
  detailsOpen: boolean;
  onDetailsToggle: () => void;
  onOpenTargetSelect: (appId: OpenTargetAppId) => void;
  openTargetApp: OpenTargetAppId;
  projectPath: string;
  onSidebarToggle: () => void;
  sidebarCollapsed: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const selectedTarget = openTargetOptions.find((option) => option.value === openTargetApp) ?? openTargetOptions[0];

  useEffect(() => {
    if (!menuOpen) return;

    const closeMenu = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".open-target-switch, .open-target-menu")) return;
      setMenuOpen(false);
    };

    document.addEventListener("pointerdown", closeMenu, true);
    return () => document.removeEventListener("pointerdown", closeMenu, true);
  }, [menuOpen]);

  return (
    <header className="topbar">
      <div className="topbar-title" />
      <div className="topbar-actions">
        <button className="icon-button subtle" aria-label="Run" type="button">
          <Play size={16} />
        </button>
        <button
          className={`model-switch open-target-switch ${menuOpen ? "active" : ""}`}
          type="button"
          title={`在 ${selectedTarget.label} 中打开 ${projectPath}`}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <OpenTargetBadge option={selectedTarget} />
          <ChevronDown size={14} />
        </button>
        {menuOpen ? (
          <div className="sidebar-popover open-target-menu">
            {openTargetOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenTargetSelect(option.value);
                }}
              >
                <OpenTargetBadge option={option} />
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        <button className={`icon-button ${detailsOpen ? "active" : ""}`} aria-label="Conversation details" type="button" onClick={onDetailsToggle}>
          <Info size={16} />
        </button>
        <button
          className={`icon-button ${!sidebarCollapsed ? "active" : ""}`}
          aria-label={sidebarCollapsed ? "显示边栏" : "隐藏边栏"}
          type="button"
          onClick={onSidebarToggle}
        >
          <PanelLeft size={16} />
        </button>
      </div>
    </header>
  );
});

function OpenTargetBadge({ option }: { option: OpenTargetOption }) {
  return <span className={`open-target-badge ${option.tone}`}>{option.iconLabel}</span>;
}

function Composer({
  activeProvider,
  branchMenuOpen,
  branchName,
  branchRef,
  branchMode,
  branches,
  branchesLoading,
  claudeFast,
  launchProfiles,
  claudeModel,
  codexModel,
  codexSpeed,
  effort,
  isRunning,
  modeMenuOpen,
  permissionMenuOpen,
  permissionMode,
  runMode,
  onAddProjectDirectory,
  onCreateBranch,
  onProviderChange,
  onSelectBranch,
  onSelectProject,
  projectName,
  projectPath,
  projectMenuOpen,
  projects,
  prompt,
  attachments,
  provider,
  providerMenuOpen,
  selectedLaunchProfiles,
  setBranchMenuOpen,
  setClaudeFast,
  setSelectedLaunchProfile,
  setClaudeModel,
  setCodexModel,
  setCodexSpeed,
  setEffort,
  setModeMenuOpen,
  setPermissionMenuOpen,
  setPermissionMode,
  setProjectMenuOpen,
  setProviderMenuOpen,
  setRunMode,
  setPrompt,
  onAttachFiles,
  onPasteAttachments,
  onRemoveAttachment,
  submit,
  compact = false
}: {
  activeProvider: { name: string; subtitle: string; model: string };
  branchMenuOpen: boolean;
  branchName: string;
  branchRef: string;
  branchMode: BranchSelectionMode;
  branches: BranchInfo[];
  branchesLoading: boolean;
  claudeFast: boolean;
  launchProfiles: Record<ProviderId, AgentLaunchProfile[]>;
  claudeModel: ClaudeModelId;
  codexModel: CodexModelId;
  codexSpeed: CodexSpeed;
  effort: "low" | "medium" | "high" | "max";
  isRunning: boolean;
  modeMenuOpen: boolean;
  permissionMenuOpen: boolean;
  permissionMode: AgentPermissionMode;
  runMode: AgentRunMode;
  onAddProjectDirectory: () => void;
  onCreateBranch: () => void;
  onProviderChange: (provider: ProviderId) => void;
  onSelectBranch: (branch: BranchInfo) => void;
  onSelectProject: (project: ProjectInfo) => void;
  projectName: string;
  projectPath: string;
  projectMenuOpen: boolean;
  projects: ProjectInfo[];
  prompt: string;
  attachments: ChatAttachment[];
  provider: ProviderId;
  providerMenuOpen: boolean;
  selectedLaunchProfiles: Record<ProviderId, string | null>;
  setBranchMenuOpen: (open: boolean) => void;
  setClaudeFast: (fast: boolean) => void;
  setSelectedLaunchProfile: (provider: ProviderId, profileId: string | null) => void;
  setClaudeModel: (model: ClaudeModelId) => void;
  setCodexModel: (model: CodexModelId) => void;
  setCodexSpeed: (speed: CodexSpeed) => void;
  setEffort: (effort: "low" | "medium" | "high" | "max") => void;
  setModeMenuOpen: (open: boolean) => void;
  setPermissionMenuOpen: (open: boolean) => void;
  setPermissionMode: (mode: AgentPermissionMode) => void;
  setProjectMenuOpen: (open: boolean) => void;
  setProviderMenuOpen: (open: boolean) => void;
  setRunMode: (mode: AgentRunMode) => void;
  setPrompt: (prompt: string) => void;
  onAttachFiles: () => void;
  onPasteAttachments: (event: ReactClipboardEvent<HTMLTextAreaElement>) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  submit: (event?: FormEvent) => void;
  compact?: boolean;
}) {
  const [modelSubmenu, setModelSubmenu] = useState<ModelSubmenu>(null);
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);
  const activeLaunchProfile = selectedProfile(launchProfiles[provider], selectedLaunchProfiles[provider]);
  const baseModelLabel = provider === "codex" ? codexModelLabel(codexModel) : claudeModelLabel(claudeModel);
  const displayModel = activeLaunchProfile ? `${activeLaunchProfile.name} · ${baseModelLabel}` : baseModelLabel;
  const displayEffort = effortLabel(effort);
  const permissionOption = permissionOptions.find((option) => option.value === permissionMode) ?? permissionOptions[2];
  const runModeOption = runModeOptions.find((option) => option.value === runMode) ?? runModeOptions[0];

  useEffect(() => {
    if (!providerMenuOpen) setModelSubmenu(null);
  }, [providerMenuOpen]);

  return (
    <form className={`codex-composer ${compact ? "compact-composer" : ""}`} onSubmit={submit}>
      {attachments.length > 0 ? <AttachmentTray attachments={attachments} onRemove={onRemoveAttachment} /> : null}
      <textarea
        aria-label="Message prompt"
        placeholder={compact ? "要求后续变更" : "可向 Codex 询问任何事。输入 @ 使用插件或提及文件"}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
          lastCompositionEndAtRef.current = Date.now();
        }}
        onPaste={(event) => void onPasteAttachments(event)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            if (isComposingInputEvent(event, isComposingRef.current)) {
              return;
            }
            if (wasRecentCompositionEnd(lastCompositionEndAtRef.current)) {
              event.preventDefault();
              return;
            }
            event.preventDefault();
            submit();
          }
        }}
      />

      <div className="composer-controls">
        <div className="composer-left-controls">
          <button className="plain-plus" aria-label="添加照片和文件" type="button" onClick={onAttachFiles}>
            <Plus size={21} />
          </button>
          <button className={`permission-chip permission-${permissionMode} ${permissionMenuOpen ? "open" : ""}`} type="button" onClick={() => setPermissionMenuOpen(!permissionMenuOpen)}>
            {permissionOption.icon}
            {permissionOption.label}
            <ChevronDown size={14} />
          </button>
        </div>

        <div className="composer-right-controls">
          <button className={`model-text ${providerMenuOpen ? "open" : ""}`} title={activeProvider.subtitle} type="button" onClick={() => setProviderMenuOpen(!providerMenuOpen)}>
            {((provider === "codex" && codexSpeed === "fast") || (provider === "claude" && claudeFast)) ? <Zap size={14} /> : provider === "codex" ? <Code2 size={14} /> : <Bot size={14} />}
            {displayModel}
            <span className="model-effort-inline">{displayEffort}</span>
            <ChevronDown size={13} />
          </button>
          <button className="round-action ghost" aria-label="Voice" type="button">
            <Mic size={17} />
          </button>
          <button className="round-action send" aria-label="Send Message" disabled={(!prompt.trim() && attachments.length === 0) || isRunning} type="submit">
            {isRunning ? <span className="spinner" /> : <ArrowUp size={19} />}
          </button>
        </div>
      </div>

      {!compact ? (
        <>
          <div className="context-row">
            <button className={`context-pill ${projectMenuOpen ? "open" : ""}`} type="button" onClick={() => setProjectMenuOpen(!projectMenuOpen)}>
              <Folder size={16} />
              {projectName}
              <ChevronDown size={13} />
            </button>
            <button className={`context-pill ${modeMenuOpen ? "open" : ""}`} type="button" onClick={() => setModeMenuOpen(!modeMenuOpen)}>
              {runModeOption.icon}
              {runModeOption.value === "local" ? "本地模式" : runModeOption.label}
              <ChevronDown size={13} />
            </button>
            <button className={`context-pill branch-pill ${branchMenuOpen ? "open" : ""} ${branchMode === "working" ? "branch-pill-working" : ""}`} type="button" onClick={() => setBranchMenuOpen(!branchMenuOpen)}>
              <GitBranch size={16} />
              <span>{branchMode === "working" ? `${branchName}（当前分支）` : branchName}</span>
              <ChevronDown size={13} />
            </button>
          </div>

          {projectMenuOpen ? <ProjectMenu projects={projects} selectedProjectPath={projectPath} onAddProjectDirectory={onAddProjectDirectory} onSelectProject={onSelectProject} /> : null}
          {modeMenuOpen ? (
            <ModeMenu
              runMode={runMode}
              onSelectRunMode={(mode) => {
                setRunMode(mode);
                setModeMenuOpen(false);
              }}
            />
          ) : null}
          {branchMenuOpen ? <BranchMenu branches={branches} selectedBranchRef={branchRef} selectedBranchMode={branchMode} loading={branchesLoading} onSelectBranch={onSelectBranch} /> : null}
        </>
      ) : null}
      {providerMenuOpen ? (
        <ProviderMenu
          activeSubmenu={modelSubmenu}
          claudeFast={claudeFast}
          launchProfiles={launchProfiles}
          claudeModel={claudeModel}
          codexModel={codexModel}
          codexSpeed={codexSpeed}
          effort={effort}
          provider={provider}
          selectedLaunchProfiles={selectedLaunchProfiles}
          onProviderChange={onProviderChange}
          onSelectClaudeFast={setClaudeFast}
          onSelectLaunchProfile={setSelectedLaunchProfile}
          onSelectClaudeModel={setClaudeModel}
          onSelectCodexModel={setCodexModel}
          onSelectCodexSpeed={setCodexSpeed}
          onSelectEffort={setEffort}
          onSubmenuChange={setModelSubmenu}
        />
      ) : null}
      {permissionMenuOpen ? (
        <PermissionMenu
          permissionMode={permissionMode}
          onSelectPermission={(mode) => {
            setPermissionMode(mode);
            setPermissionMenuOpen(false);
          }}
        />
      ) : null}
    </form>
  );
}

function isComposingInputEvent(event: ReactKeyboardEvent<HTMLTextAreaElement>, isComposing: boolean): boolean {
  const nativeEvent = event.nativeEvent as KeyboardEvent & { isComposing?: boolean; keyCode?: number };
  return isComposing || nativeEvent.isComposing === true || nativeEvent.keyCode === 229;
}

function wasRecentCompositionEnd(lastCompositionEndAt: number): boolean {
  return Date.now() - lastCompositionEndAt < 100;
}

function AttachmentTray({ attachments, onRemove }: { attachments: ChatAttachment[]; onRemove: (attachmentId: string) => void }) {
  return (
    <div className="attachment-tray">
      {attachments.map((attachment) => (
        <div className={`attachment-chip attachment-${attachment.kind}`} key={attachment.id} title={attachment.path}>
          {attachment.kind === "image" ? (
            <img src={`file://${attachment.path}`} alt="" onError={(event) => event.currentTarget.classList.add("hidden-preview")} />
          ) : (
            <span className="attachment-file-icon">
              <FileText size={20} />
            </span>
          )}
          <span className="attachment-meta">
            <span>{attachment.name}</span>
            <small>{attachment.kind === "image" ? "图片" : attachment.mediaType || formatAttachmentSize(attachment.size) || "文件"}</small>
          </span>
          <button aria-label={`移除 ${attachment.name}`} type="button" onClick={() => onRemove(attachment.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function PermissionMenu({
  onSelectPermission,
  permissionMode
}: {
  onSelectPermission: (mode: AgentPermissionMode) => void;
  permissionMode: AgentPermissionMode;
}) {
  return (
    <div className="floating-menu permission-menu">
      {permissionOptions.map((option) => (
        <button className={`permission-option permission-${option.value} ${permissionMode === option.value ? "active" : ""}`} key={option.value} type="button" onClick={() => onSelectPermission(option.value)}>
          {option.icon}
          <span>{option.label}</span>
          {permissionMode === option.value ? <Check size={16} /> : null}
        </button>
      ))}
    </div>
  );
}

function ProjectMenu({
  onAddProjectDirectory,
  onSelectProject,
  projects,
  selectedProjectPath
}: {
  onAddProjectDirectory: () => void;
  onSelectProject: (project: ProjectInfo) => void;
  projects: ProjectInfo[];
  selectedProjectPath: string;
}) {
  return (
    <div className="floating-menu project-menu">
      <label className="menu-search">
        <Search size={15} />
        <input placeholder="搜索项目" />
      </label>
      <div className="menu-options">
        {projects.map((project) => (
          <button key={project.path} title={project.path} type="button" onClick={() => onSelectProject(project)}>
            <Folder size={16} />
            <span>{project.name}</span>
            {project.path === selectedProjectPath ? <Check size={16} /> : null}
          </button>
        ))}
      </div>
      <div className="menu-divider" />
      <button className="menu-bottom" type="button" onClick={onAddProjectDirectory}>
        <FolderPlus size={16} />
        添加新项目
      </button>
      <button className="menu-bottom" type="button">
        <Archive size={16} />
        不使用项目
      </button>
    </div>
  );
}

function ModeMenu({
  onSelectRunMode,
  runMode
}: {
  onSelectRunMode: (mode: AgentRunMode) => void;
  runMode: AgentRunMode;
}) {
  return (
    <div className="floating-menu mode-menu">
      <p>启动模式</p>
      {runModeOptions.map((option) => (
        <button key={option.value} type="button" onClick={() => onSelectRunMode(option.value)}>
          {option.icon}
          {option.label}
          {runMode === option.value ? <Check size={16} /> : null}
        </button>
      ))}
    </div>
  );
}

function BranchMenu({
  branches,
  loading,
  selectedBranchRef,
  selectedBranchMode,
  onSelectBranch
}: {
  branches: BranchInfo[];
  loading: boolean;
  selectedBranchRef: string;
  selectedBranchMode: BranchSelectionMode;
  onSelectBranch: (branch: BranchInfo) => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const matchingBranches = branches.filter((branch) => branchMatchesQuery(branch, normalizedQuery));
  const workingBranches = matchingBranches.filter((branch) => branch.mode === "working").slice(0, 1);
  const cleanBranches = matchingBranches.filter((branch) => (branch.mode || "clean") === "clean").slice(0, normalizedQuery ? 24 : 7);

  return (
    <div className="floating-menu branch-menu">
      <label className="menu-search">
        <Search size={15} />
        <input placeholder="搜索分支" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {loading ? <span className="menu-empty">正在读取分支...</span> : null}
      {!loading && workingBranches.length > 0 ? (
        <>
          <p>本地文件状态</p>
          <div className="branch-options">
            {workingBranches.map((branch) => {
              const selected = selectedBranchMode === "working" && (branch.ref || branch.name) === selectedBranchRef;
              return (
                <button className={`branch-option branch-option-working ${selected ? "active" : ""}`} key={`working:${branch.ref || branch.name}`} title={branch.ref || branch.name} type="button" onClick={() => onSelectBranch(branch)}>
                  <GitBranch size={16} />
                  <span className="menu-copy">
                    <strong>{branch.name}</strong>
                    <small>含本地代码更改</small>
                  </span>
                  {selected ? <Check size={16} /> : null}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      {!loading ? (
        <>
          <p>分支</p>
          <div className="branch-options">
            {cleanBranches.length === 0 ? <span className="menu-empty">未找到分支</span> : null}
            {cleanBranches.map((branch) => {
              const ref = branch.ref || branch.name;
              const selected = selectedBranchMode === "clean" && ref === selectedBranchRef;
              return (
                <button className={`branch-option ${selected ? "active" : ""}`} key={`clean:${ref}`} title={ref} type="button" onClick={() => onSelectBranch(branch)}>
                  <GitBranch size={16} />
                  {branch.remote ? (
                    <span className="menu-copy">
                      <strong>{branch.name}</strong>
                      <small>origin</small>
                    </span>
                  ) : (
                    <span>{branch.name}</span>
                  )}
                  {selected ? <Check size={16} /> : null}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ProviderMenu({
  activeSubmenu,
  claudeFast,
  launchProfiles,
  claudeModel,
  codexModel,
  codexSpeed,
  effort,
  provider,
  selectedLaunchProfiles,
  onProviderChange,
  onSelectClaudeFast,
  onSelectLaunchProfile,
  onSelectClaudeModel,
  onSelectCodexModel,
  onSelectCodexSpeed,
  onSelectEffort,
  onSubmenuChange
}: {
  activeSubmenu: ModelSubmenu;
  claudeFast: boolean;
  launchProfiles: Record<ProviderId, AgentLaunchProfile[]>;
  claudeModel: ClaudeModelId;
  codexModel: CodexModelId;
  codexSpeed: CodexSpeed;
  effort: "low" | "medium" | "high" | "max";
  provider: ProviderId;
  selectedLaunchProfiles: Record<ProviderId, string | null>;
  onProviderChange: (provider: ProviderId) => void;
  onSelectClaudeFast: (fast: boolean) => void;
  onSelectLaunchProfile: (provider: ProviderId, profileId: string | null) => void;
  onSelectClaudeModel: (model: ClaudeModelId) => void;
  onSelectCodexModel: (model: CodexModelId) => void;
  onSelectCodexSpeed: (speed: CodexSpeed) => void;
  onSelectEffort: (effort: "low" | "medium" | "high" | "max") => void;
  onSubmenuChange: (submenu: ModelSubmenu) => void;
}) {
  const providerSubmenu = provider === "codex" ? "codexModel" : "claudeModel";
  const providerProfiles = enabledLaunchProfiles(launchProfiles[provider]);
  const selectedProfileId = selectedProfile(providerProfiles, selectedLaunchProfiles[provider])?.id ?? null;

  return (
    <>
      <div className="floating-menu provider-menu model-menu-main">
        <p className="menu-kicker">智能体</p>
        <button
          className={provider === "codex" ? "active" : ""}
          type="button"
          onClick={() => {
            onProviderChange("codex");
            onSubmenuChange(null);
          }}
          onMouseEnter={() => onSubmenuChange(null)}
        >
          <Code2 size={16} />
          <span>Codex</span>
          {provider === "codex" ? <Check size={16} /> : null}
        </button>
        <button
          className={provider === "claude" ? "active" : ""}
          type="button"
          onClick={() => {
            onProviderChange("claude");
            onSubmenuChange(null);
          }}
          onMouseEnter={() => onSubmenuChange(null)}
        >
          <Bot size={16} />
          <span>Claude</span>
          {provider === "claude" ? <Check size={16} /> : null}
        </button>

        <div className="menu-divider" />
        <p className="menu-kicker">智能</p>
        {effortOptions.map((option) => (
          <button key={option.value} type="button" onClick={() => onSelectEffort(option.value)} onMouseEnter={() => onSubmenuChange(null)}>
            <span />
            <span>{option.label}</span>
            {effort === option.value ? <Check size={16} /> : null}
          </button>
        ))}

        <div className="menu-divider" />
        {providerProfiles.length > 0 ? (
          <>
            {providerProfiles.map((profile) => (
              <button key={profile.id} type="button" title={profileSummary(profile)} onClick={() => onSelectLaunchProfile(provider, profile.id)} onMouseEnter={() => onSubmenuChange(null)}>
                {provider === "codex" ? <Zap size={16} /> : <Bot size={16} />}
                <span>{profile.name}</span>
                {selectedProfileId === profile.id ? <Check size={16} /> : null}
              </button>
            ))}
            <div className="menu-divider" />
          </>
        ) : null}
        <button
          className={activeSubmenu === providerSubmenu ? "active" : ""}
          type="button"
          onClick={() => onSubmenuChange(activeSubmenu === providerSubmenu ? null : providerSubmenu)}
          onMouseEnter={() => onSubmenuChange(providerSubmenu)}
        >
          {provider === "codex" ? <Zap size={16} /> : <Bot size={16} />}
          <span>{(() => {
            const modelName = provider === "codex" ? codexModelFullLabel(codexModel) : claudeModelFullLabel(claudeModel);
            return selectedProfileId ? modelName : modelName;
          })()}</span>
          <ChevronRight size={15} />
        </button>
        {provider === "codex" ? (
          <button
            className={activeSubmenu === "codexSpeed" ? "active" : ""}
            type="button"
            onClick={() => onSubmenuChange(activeSubmenu === "codexSpeed" ? null : "codexSpeed")}
            onMouseEnter={() => onSubmenuChange("codexSpeed")}
          >
            <Gauge size={16} />
            <span>速度</span>
            <ChevronRight size={15} />
          </button>
        ) : (
          <button type="button" onClick={() => onSelectClaudeFast(!claudeFast)} onMouseEnter={() => onSubmenuChange(null)}>
            <Zap size={16} />
            <span>Fast</span>
            {claudeFast ? <Check size={16} /> : null}
          </button>
        )}
      </div>

      {activeSubmenu === "codexModel" ? (
        <div className="floating-menu model-submenu codex-model-submenu">
          <p className="menu-kicker">模型</p>
          {codexModelOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => { onSelectLaunchProfile("codex", null); onSelectCodexModel(option.value); }}>
              <Zap size={16} />
              <span>{option.label}</span>
              {!selectedProfileId && codexModel === option.value ? <Check size={16} /> : null}
            </button>
          ))}
          <button type="button">
            <span />
            <span>其他模型</span>
            <ChevronRight size={15} />
          </button>
        </div>
      ) : null}

      {activeSubmenu === "codexSpeed" ? (
        <div className="floating-menu model-submenu codex-speed-submenu">
          <p className="menu-kicker">速度</p>
          {codexSpeedOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => onSelectCodexSpeed(option.value)}>
              <span />
              <span className="menu-copy">
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </span>
              {codexSpeed === option.value ? <Check size={16} /> : null}
            </button>
          ))}
        </div>
      ) : null}

      {activeSubmenu === "claudeModel" ? (
        <div className="floating-menu model-submenu claude-model-submenu">
          <p className="menu-kicker">Claude 模型</p>
          {claudeModelOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => { onSelectLaunchProfile("claude", null); onSelectClaudeModel(option.value); }}>
              <Bot size={16} />
              <span>{option.label}</span>
              {!selectedProfileId && claudeModel === option.value ? <Check size={16} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

function ChatDetailView({
  activeProvider,
  branchMenuOpen,
  branchName,
  branchRef,
  branchMode,
  branches,
  branchesLoading,
  claudeFast,
  launchProfiles,
  claudeModel,
  codexModel,
  codexSpeed,
  effort,
  isRunning,
  modeMenuOpen,
  permissionMenuOpen,
  permissionMode,
  runMode,
  onAddProjectDirectory,
  onCreateBranch,
  onProviderChange,
  onSelectBranch,
  onSelectProject,
  projectName,
  projectPath,
  projectMenuOpen,
  projects,
  prompt,
  attachments,
  provider,
  providerMenuOpen,
  selectedLaunchProfiles,
  setBranchMenuOpen,
  setClaudeFast,
  setSelectedLaunchProfile,
  setClaudeModel,
  setCodexModel,
  setCodexSpeed,
  setEffort,
  setModeMenuOpen,
  setPermissionMenuOpen,
  setPermissionMode,
  setProjectMenuOpen,
  setProviderMenuOpen,
  setRunMode,
  setPrompt,
  onAttachFiles,
  onPasteAttachments,
  onRemoveAttachment,
  submit,
  title,
  detailPanelOpen,
  transcript,
  transcriptLoading,
  liveActivity,
  liveMessages,
  openTargetApp,
  selectedSession,
  onOpenFile,
  onSessionMenuOpen
}: {
  activeProvider: { name: string; subtitle: string; model: string };
  branchMenuOpen: boolean;
  branchName: string;
  branchRef: string;
  branchMode: BranchSelectionMode;
  branches: BranchInfo[];
  branchesLoading: boolean;
  claudeFast: boolean;
  launchProfiles: Record<ProviderId, AgentLaunchProfile[]>;
  claudeModel: ClaudeModelId;
  codexModel: CodexModelId;
  codexSpeed: CodexSpeed;
  effort: "low" | "medium" | "high" | "max";
  isRunning: boolean;
  modeMenuOpen: boolean;
  permissionMenuOpen: boolean;
  permissionMode: AgentPermissionMode;
  runMode: AgentRunMode;
  onAddProjectDirectory: () => void;
  onCreateBranch: () => void;
  onProviderChange: (provider: ProviderId) => void;
  onSelectBranch: (branch: BranchInfo) => void;
  onSelectProject: (project: ProjectInfo) => void;
  projectName: string;
  projectPath: string;
  projectMenuOpen: boolean;
  projects: ProjectInfo[];
  prompt: string;
  attachments: ChatAttachment[];
  provider: ProviderId;
  providerMenuOpen: boolean;
  selectedLaunchProfiles: Record<ProviderId, string | null>;
  setBranchMenuOpen: (open: boolean) => void;
  setClaudeFast: (fast: boolean) => void;
  setSelectedLaunchProfile: (provider: ProviderId, profileId: string | null) => void;
  setClaudeModel: (model: ClaudeModelId) => void;
  setCodexModel: (model: CodexModelId) => void;
  setCodexSpeed: (speed: CodexSpeed) => void;
  setEffort: (effort: "low" | "medium" | "high" | "max") => void;
  setModeMenuOpen: (open: boolean) => void;
  setPermissionMenuOpen: (open: boolean) => void;
  setPermissionMode: (mode: AgentPermissionMode) => void;
  setProjectMenuOpen: (open: boolean) => void;
  setProviderMenuOpen: (open: boolean) => void;
  setRunMode: (mode: AgentRunMode) => void;
  setPrompt: (prompt: string) => void;
  onAttachFiles: () => void;
  onPasteAttachments: (event: ReactClipboardEvent<HTMLTextAreaElement>) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  submit: (event?: FormEvent) => void;
  title: string;
  detailPanelOpen: boolean;
  transcript: SessionTranscript | null;
  transcriptLoading: boolean;
  liveActivity: LiveActivity | null;
  liveMessages: AgentMessage[];
  openTargetApp: OpenTargetAppId;
  selectedSession: LocalSession | null;
  onOpenFile: (file: OpenableFile) => void;
  onSessionMenuOpen: (session: LocalSession, event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const displayTitle = cleanSessionTitle(transcript?.title || title);
  const turns = transcript?.turns ?? [];
  const detailBodyRef = useRef<HTMLElement>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const updateJumpToLatestVisibility = () => {
    const body = detailBodyRef.current;
    if (!body) return;
    const distanceFromBottom = body.scrollHeight - body.scrollTop - body.clientHeight;
    const shouldShow = distanceFromBottom > 220;
    setShowJumpToLatest((visible) => (visible === shouldShow ? visible : shouldShow));
  };

  const scrollToLatest = (behavior: ScrollBehavior = "smooth") => {
    const body = detailBodyRef.current;
    if (!body) return;
    body.scrollTo({ top: body.scrollHeight, behavior });
    if (behavior === "auto") {
      setShowJumpToLatest(false);
    }
  };

  useEffect(() => {
    if (transcriptLoading || !transcript) setShowJumpToLatest(false);
  }, [transcript?.id, transcriptLoading]);

  useEffect(() => {
    if (transcriptLoading || !transcript || turns.length === 0) return;

    const firstFrame = requestAnimationFrame(() => {
      scrollToLatest("auto");
      requestAnimationFrame(() => scrollToLatest("auto"));
    });

    return () => cancelAnimationFrame(firstFrame);
  }, [transcript?.id, transcriptLoading, turns.length]);

  useEffect(() => {
    if (liveMessages.length === 0 && !liveActivity) return;
    const frame = requestAnimationFrame(() => scrollToLatest("auto"));
    return () => cancelAnimationFrame(frame);
  }, [liveActivity?.updatedAt, liveMessages.length]);

  return (
    <div className={`chat-detail-shell ${detailPanelOpen ? "with-side-panel" : "side-panel-closed"}`}>
      <header className="chat-detail-header">
        <h2>{displayTitle}</h2>
        <button
          aria-label="Conversation options"
          className="chat-header-more"
          type="button"
          onClick={(event) => {
            if (selectedSession) onSessionMenuOpen(selectedSession, event);
          }}
        >
          <MoreHorizontal size={17} />
        </button>
      </header>

      <section className="chat-detail-body" ref={detailBodyRef} onScroll={updateJumpToLatestVisibility}>
        {transcriptLoading && liveMessages.length === 0 && !liveActivity ? <p className="detail-empty-state">正在读取本地 session...</p> : null}
        {!transcriptLoading && turns.length === 0 && liveMessages.length === 0 && !liveActivity ? <p className="detail-empty-state">这个 session 暂时没有可渲染的消息。</p> : null}
        {turns.map((turn) => (
          <SessionTurnView key={turn.id} openTargetApp={openTargetApp} onOpenFile={onOpenFile} turn={turn} />
        ))}
        {liveMessages.length > 0 ? (
          <section className="detail-live-messages">
            <LiveMessageStack messages={liveMessages} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
          </section>
        ) : null}
        {liveActivity ? <LiveRunActivity activity={liveActivity} /> : null}
      </section>

      {detailPanelOpen ? <SessionSidePanel transcript={transcript} /> : null}

      {showJumpToLatest ? (
        <button className="jump-latest-button" type="button" aria-label="跳到最新消息" onClick={() => scrollToLatest()}>
          <ArrowDown size={24} />
        </button>
      ) : null}

      <div className="detail-composer-wrap">
        <Composer
          activeProvider={activeProvider}
          branchMenuOpen={branchMenuOpen}
          branchName={branchName}
          branchRef={branchRef}
          branchMode={branchMode}
          branches={branches}
          branchesLoading={branchesLoading}
          claudeFast={claudeFast}
          launchProfiles={launchProfiles}
          claudeModel={claudeModel}
          codexModel={codexModel}
          codexSpeed={codexSpeed}
          effort={effort}
          isRunning={isRunning}
          modeMenuOpen={modeMenuOpen}
          permissionMenuOpen={permissionMenuOpen}
          permissionMode={permissionMode}
          runMode={runMode}
          onAddProjectDirectory={onAddProjectDirectory}
          onCreateBranch={onCreateBranch}
          onProviderChange={onProviderChange}
          onSelectBranch={onSelectBranch}
          onSelectProject={onSelectProject}
          projectName={projectName}
          projectPath={projectPath}
          projectMenuOpen={projectMenuOpen}
          projects={projects}
          prompt={prompt}
          attachments={attachments}
          provider={provider}
          providerMenuOpen={providerMenuOpen}
          selectedLaunchProfiles={selectedLaunchProfiles}
          setBranchMenuOpen={setBranchMenuOpen}
          setClaudeFast={setClaudeFast}
          setSelectedLaunchProfile={setSelectedLaunchProfile}
          setClaudeModel={setClaudeModel}
          setCodexModel={setCodexModel}
          setCodexSpeed={setCodexSpeed}
          setEffort={setEffort}
          setModeMenuOpen={setModeMenuOpen}
          setPermissionMenuOpen={setPermissionMenuOpen}
          setPermissionMode={setPermissionMode}
          setProjectMenuOpen={setProjectMenuOpen}
          setProviderMenuOpen={setProviderMenuOpen}
          setRunMode={setRunMode}
          setPrompt={setPrompt}
          onAttachFiles={onAttachFiles}
          onPasteAttachments={onPasteAttachments}
          onRemoveAttachment={onRemoveAttachment}
          submit={submit}
          compact
        />
      </div>
    </div>
  );
}

function LiveMessageStack({ messages, onOpenFile, openTargetApp }: { messages: AgentMessage[]; onOpenFile?: (file: OpenableFile) => void; openTargetApp?: OpenTargetAppId }) {
  type LiveMessageGroup = {
    id: string;
    user: AgentMessage | null;
    replies: AgentMessage[];
    notices: AgentMessage[];
  };

  const groups: LiveMessageGroup[] = [];
  let current: LiveMessageGroup | null = null;

  for (const message of messages) {
    if (message.role === "user") {
      current = { id: message.id, user: message, replies: [], notices: [] };
      groups.push(current);
      continue;
    }

    if (!current) {
      current = { id: message.id, user: null, replies: [], notices: [] };
      groups.push(current);
    }

    if (message.role === "assistant" && message.status !== "error") {
      current.replies.push(message);
    } else {
      current.notices.push(message);
    }
  }

  return (
    <>
      {groups.map((group) => (
        <article className="session-turn live-session-turn" key={group.id}>
          {group.user ? (
            <div className="user-query-row">
              <div className="user-query-bubble">{renderInlineText(cleanDisplayText(group.user.content))}</div>
            </div>
          ) : null}
          {group.replies.map((message) => (
            <section className="assistant-answer-block live-assistant-answer" key={message.id}>
              <SmoothAssistantAnswer
                text={message.content}
                streaming={message.status === "streaming"}
                onOpenFile={onOpenFile}
                openTargetApp={openTargetApp}
              />
              <div className="answer-actions">
                <button aria-label="复制回复" title="复制回复" type="button" onClick={() => copyToClipboard(message.content)}>
                  <Clipboard size={15} />
                </button>
                <span className="answer-time">{formatClockTime(message.timestamp)}</span>
              </div>
            </section>
          ))}
          {group.notices.map((message) => (
            <LiveNoticeMessage key={message.id} message={message} />
          ))}
        </article>
      ))}
    </>
  );
}

function SmoothAssistantAnswer({
  onOpenFile,
  openTargetApp,
  streaming,
  text
}: {
  onOpenFile?: (file: OpenableFile) => void;
  openTargetApp?: OpenTargetAppId;
  streaming: boolean;
  text: string;
}) {
  const [displayText, setDisplayText] = useState(() => (streaming ? "" : text));
  const displayRef = useRef(displayText);

  useEffect(() => {
    if (!text.startsWith(displayRef.current)) {
      displayRef.current = "";
      setDisplayText("");
    }

    let frame = 0;
    let lastFrameAt = performance.now();

    const step = (now: number) => {
      if (displayRef.current.length >= text.length) return;

      const elapsed = Math.max(16, now - lastFrameAt);
      lastFrameAt = now;
      const lag = text.length - displayRef.current.length;
      const charsPerSecond = streaming ? (lag > 240 ? 620 : lag > 80 ? 320 : 150) : 900;
      const nextLength = Math.min(text.length, displayRef.current.length + Math.max(1, Math.floor((charsPerSecond * elapsed) / 1000)));
      const nextText = text.slice(0, nextLength);
      displayRef.current = nextText;
      setDisplayText(nextText);
      frame = requestAnimationFrame(step);
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [streaming, text]);

  if (onOpenFile && openTargetApp) {
    return <MarkdownContent className="assistant-answer-text" text={displayText} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />;
  }

  return <div className="assistant-answer-text">{formatAnswerText(displayText)}</div>;
}

function LiveNoticeMessage({ message }: { message: AgentMessage }) {
  const isError = message.status === "error";

  return (
    <article className={`message-bubble ${isError ? "error" : ""}`}>
      <p>{message.content}</p>
    </article>
  );
}

function LiveRunActivity({ activity }: { activity: LiveActivity }) {
  const elapsedSeconds = Math.max(1, Math.round((Date.now() - activity.startedAt) / 1000));

  return (
    <div className={`live-run-status ${activity.phase}`}>
      <div className="live-run-label">
        {activity.phase === "tool" ? <TerminalSquare size={15} /> : null}
        <span>{activity.text}</span>
        {activity.phase === "tool" ? <span className="live-run-elapsed">{`已处理 ${elapsedSeconds}s`}</span> : null}
      </div>
      {activity.details.length > 0 ? (
        <div className="live-run-details" aria-label="中间执行过程">
          {activity.details.map((detail, index) => (
            <pre className="live-run-detail" key={`${activity.startedAt}-${index}`}>{detail}</pre>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const SessionTurnView = memo(function SessionTurnView({ openTargetApp, onOpenFile, turn }: { openTargetApp: OpenTargetAppId; onOpenFile: (file: OpenableFile) => void; turn: SessionTurn }) {
  const toolItems = turn.items.filter((item) => item.kind !== "assistant");
  const toolStackEntries = useMemo(() => groupToolStackEntries(toolItems), [toolItems]);
  const finalAnswer = turn.finalAnswer || turn.items.find((item) => item.kind === "assistant")?.text || "";
  const completed = turn.status === "completed" && Boolean(finalAnswer);
  const duration = formatDuration(turn.startedAt, turn.completedAt);
  const userText = cleanDisplayText(turn.userText);
  const userImages = turn.userImages || [];
  const answerTime = formatClockTime(turn.completedAt || turn.startedAt);
  const [toolsOpen, setToolsOpen] = useState(!completed);

  useEffect(() => {
    setToolsOpen(!completed);
  }, [turn.id, completed]);

  return (
    <article className="session-turn">
      <div className="user-query-row">
        <div className="user-query-bubble">
          {userImages.length > 0 ? <UserImageStrip images={userImages} /> : null}
          {userText ? <div className="user-query-text">{renderInlineText(userText)}</div> : null}
        </div>
      </div>

      {toolItems.length > 0 ? (
        <details className="turn-tools" open={toolsOpen} onToggle={(event) => setToolsOpen(event.currentTarget.open)}>
          <summary>
            <span>{completed ? `已处理 ${duration}` : "处理中"}</span>
            <ChevronDown size={15} />
          </summary>
          {toolsOpen ? (
            <div className="tool-stack">
              {toolStackEntries.map((entry) => (
                entry.type === "group" ? (
                  <ToolTraceGroup key={entry.id} items={entry.items} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
                ) : (
                  <ToolTraceItem key={entry.item.id} item={entry.item} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
                )
              ))}
            </div>
          ) : null}
        </details>
      ) : !completed ? (
        <div className="turn-divider"><span>{completed ? `已处理 ${duration}` : "处理中"}</span></div>
      ) : null}

      {finalAnswer ? (
        <section className="assistant-answer-block">
          <MarkdownContent className="assistant-answer-text" text={finalAnswer} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
          <div className="answer-actions">
            <button aria-label="复制回复" title="复制回复" type="button" onClick={() => copyToClipboard(finalAnswer)}>
              <Clipboard size={15} />
            </button>
            {answerTime ? <span className="answer-time">{answerTime}</span> : null}
          </div>
        </section>
      ) : null}
    </article>
  );
});

function imageDisplaySrc(image: SessionImage): string {
  if (image.path) return `file://${image.path}`;
  if (image.dataUrl) return image.dataUrl;
  return "";
}

const UserImageStrip = memo(function UserImageStrip({ images }: { images: SessionImage[] }) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  function handleDoubleClick(image: SessionImage) {
    if (image.path) {
      void window.codingx?.openPath?.({ appId: "finder", path: image.path });
      return;
    }
  }

  useEffect(() => {
    if (previewIndex === null) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setPreviewIndex(null);
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [previewIndex]);

  const previewImage = previewIndex !== null ? images[previewIndex] : null;
  const previewSrc = previewImage ? imageDisplaySrc(previewImage) : "";

  return (
    <>
      <div className="user-query-images">
        {images.map((image, index) => {
          const src = imageDisplaySrc(image);
          if (!src) return null;
          const label = image.path ? image.path.split("/").pop() || "图片" : `图片 ${index + 1}`;
          return (
            <button
              className="user-query-image"
              key={image.path || `img-${index}`}
              type="button"
              title={image.path ? `${label}\n双击在系统中打开` : "单击查看大图"}
              onClick={() => setPreviewIndex(index)}
              onDoubleClick={() => handleDoubleClick(image)}
            >
              <img alt={label} src={src} onError={(event) => event.currentTarget.classList.add("hidden-preview")} />
            </button>
          );
        })}
      </div>
      {previewImage && previewSrc ? (
        <div className="image-preview-overlay" role="dialog" aria-modal onClick={() => setPreviewIndex(null)}>
          <img alt="预览" className="image-preview-canvas" src={previewSrc} onClick={(event) => event.stopPropagation()} />
          <button aria-label="关闭预览" className="image-preview-close" type="button" onClick={() => setPreviewIndex(null)}>
            <X size={20} />
          </button>
          {previewImage.path ? (
            <button
              className="image-preview-open"
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                if (previewImage.path) void window.codingx?.openPath?.({ appId: "finder", path: previewImage.path });
              }}
            >
              在 Finder 中显示
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
});

const ToolTraceGroup = memo(function ToolTraceGroup({ items, onOpenFile, openTargetApp }: { items: SessionItem[]; onOpenFile: (file: OpenableFile) => void; openTargetApp: OpenTargetAppId }) {
  const hasFailure = items.some((item) => item.status === "failed");
  const timestamp = toolGroupTimeRange(items);
  const groupKey = items.map((item) => item.id).join("|");
  const [open, setOpen] = useState(hasFailure);

  useEffect(() => {
    setOpen(hasFailure);
  }, [groupKey, hasFailure]);

  return (
    <details className={`tool-trace-group ${hasFailure ? "failed" : ""}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span className="tool-trace-icon">{toolGroupIcon(items)}</span>
        <span className="tool-trace-title">{toolGroupSummary(items)}</span>
        {timestamp ? <span className="tool-trace-time">{timestamp}</span> : null}
        {hasFailure ? <span className="tool-status failed">含失败</span> : null}
        <ChevronDown size={14} />
      </summary>
      <div className="tool-trace-group-body">
        {items.map((item) => (
          <ToolTraceCompactItem key={item.id} item={item} />
        ))}
      </div>
    </details>
  );
});

const ToolTraceCompactItem = memo(function ToolTraceCompactItem({ item }: { item: SessionItem }) {
  const status = item.status && item.status !== "completed" ? statusCopy(item.status) : "";

  return (
    <div className={`tool-trace-compact-item ${item.status === "failed" ? "failed" : ""}`} title={toolTraceCompactTooltip(item)}>
      <span className="tool-trace-compact-title">{toolTraceCompactTitle(item)}</span>
      {status ? <span className={`tool-trace-compact-meta ${item.status || ""}`}>{status}</span> : null}
    </div>
  );
});

const ToolTraceItem = memo(function ToolTraceItem({ item, onOpenFile, openTargetApp }: { item: SessionItem; onOpenFile: (file: OpenableFile) => void; openTargetApp: OpenTargetAppId }) {
  const hasBody = Boolean(item.text || item.input || item.output);
  const fileEntries = extractOpenableFiles(item);
  const isNarration = (item.kind === "reasoning" || item.kind === "system") && item.text && !item.input && !item.output;
  const timestamp = formatClockTime(item.timestamp);

  if (isNarration) {
    return (
      <div className="tool-trace-text">
        <MarkdownContent text={item.text || ""} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
        {timestamp ? <span className="tool-trace-text-time">{timestamp}</span> : null}
      </div>
    );
  }

  const line = (
    <>
      <span className="tool-trace-icon">{toolTraceIcon(item)}</span>
      <span className="tool-trace-title">{toolTraceSummary(item)}</span>
      {timestamp ? <span className="tool-trace-time">{timestamp}</span> : null}
      {item.status && item.status !== "completed" ? (
        <span className={`tool-status ${item.status}`}>{statusCopy(item.status)}</span>
      ) : null}
    </>
  );

  if (!hasBody && fileEntries.length === 0) {
    return (
      <div className={`tool-trace-item tool-trace-static ${item.status === "failed" ? "failed" : ""}`}>
        <div className="tool-trace-summary">
          {line}
          <span className="tool-trace-spacer" />
        </div>
      </div>
    );
  }

  if (!hasBody) {
    return (
      <div className={`tool-trace-item tool-trace-static ${item.status === "failed" ? "failed" : ""}`}>
        <div className="tool-trace-summary">
          {line}
          <span className="tool-trace-spacer" />
        </div>
        <FileChangeList files={fileEntries} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
      </div>
    );
  }

  return (
    <details className={`tool-trace-item ${item.status === "failed" ? "failed" : ""}`} open={item.status === "failed"}>
      <summary>
        {line}
        <ChevronDown size={14} />
      </summary>
      <div className="tool-trace-body">
        <FileChangeList files={fileEntries} onOpenFile={onOpenFile} openTargetApp={openTargetApp} />
        {item.text ? <MarkdownContent className="tool-trace-body-text" text={item.text} onOpenFile={onOpenFile} openTargetApp={openTargetApp} /> : null}
        {item.input ? (
          <pre>
            <span>输入</span>
            {item.input}
          </pre>
        ) : null}
        {item.output ? (
          <pre>
            <span>输出</span>
            {item.output}
          </pre>
        ) : null}
      </div>
    </details>
  );
});

function FileChangeList({ files, onOpenFile, openTargetApp }: { files: OpenableFile[]; onOpenFile: (file: OpenableFile) => void; openTargetApp: OpenTargetAppId }) {
  if (files.length === 0) return null;
  const selectedTarget = openTargetOptions.find((option) => option.value === openTargetApp) ?? openTargetOptions[0];

  return (
    <div className="file-change-list">
      {files.map((file) => (
        <button key={`${file.path}:${file.line || 0}:${file.column || 0}`} type="button" title={`在 ${selectedTarget.label} 中打开 ${file.path}`} onClick={() => onOpenFile(file)}>
          <span className="file-change-icon"><Code2 size={14} /></span>
          <span className="file-change-name">{shortFileLabel(file.path)}</span>
          {file.line ? <small>{file.line}</small> : null}
        </button>
      ))}
    </div>
  );
}

function SessionSidePanel({ transcript }: { transcript: SessionTranscript | null }) {
  const turns = transcript?.turns ?? [];
  const toolCount = turns.reduce((count, turn) => count + turn.items.filter((item) => item.kind !== "assistant").length, 0);
  const completedCount = turns.filter((turn) => turn.status === "completed").length;

  return (
    <aside className="git-panel session-side-panel">
      <h3>进度</h3>
      <button type="button"><Check size={17} />读取本地 session</button>
      <button type="button"><Check size={17} />解析 {turns.length || 0} 个 query</button>
      <button type="button"><Check size={17} />渲染 {toolCount} 个工具调用</button>
      <div className="side-divider" />
      <h3>Git</h3>
      <button type="button"><Archive size={17} />变更</button>
      <button type="button"><Laptop size={17} />本地</button>
      <button type="button"><GitBranch size={17} />master</button>
      <button className="disabled" type="button"><Circle size={17} />提交</button>
      <p>{completedCount > 0 ? `${completedCount} 个回复已完成` : "暂无完成回复"}</p>
      <h3>来源</h3>
      <button type="button"><TerminalSquare size={17} />{transcript?.provider || "local"}</button>
    </aside>
  );
}

function requestModel(provider: ProviderId, codexModel: CodexModelId, claudeModel: ClaudeModelId): string | undefined {
  if (provider === "codex") return codexModel;
  return claudeModel === "default" ? undefined : claudeModel;
}

function enabledLaunchProfiles(profiles: AgentLaunchProfile[] = []): AgentLaunchProfile[] {
  return profiles.filter((profile) => profile.enabled);
}

function selectedProfile(profiles: AgentLaunchProfile[] = [], selectedId?: string | null): AgentLaunchProfile | undefined {
  const enabled = enabledLaunchProfiles(profiles);
  return enabled.find((profile) => profile.id === selectedId) ?? undefined;
}

function profileSummary(profile: AgentLaunchProfile): string {
  return [profile.command, profile.args, profile.model].filter(Boolean).join(" ") || profile.name;
}

function preferredBranch(branches: BranchInfo[]): BranchInfo | null {
  return branches.find((branch) => branch.current && (branch.mode || "clean") === "clean") ?? branches.find((branch) => (branch.mode || "clean") === "clean") ?? branches[0] ?? null;
}

function branchMatchesQuery(branch: BranchInfo, query: string): boolean {
  if (!query) return true;
  const ref = branch.ref || branch.name;
  return [branch.name, ref, branch.remote ? `origin/${branch.name}` : ""].some((value) => value.toLowerCase().includes(query));
}

function codexModelLabel(model: CodexModelId): string {
  return model === "gpt-5.4" ? "Codex 5.4" : "Codex 5.5";
}

function codexModelFullLabel(model: CodexModelId): string {
  return codexModelOptions.find((option) => option.value === model)?.label ?? "GPT-5.5";
}

function claudeModelLabel(model: ClaudeModelId): string {
  if (model === "sonnet-1m") return "Sonnet 1M";
  if (model === "opus-1m") return "Opus 1M";
  if (model === "haiku") return "Haiku";
  if (model === "sonnet") return "Sonnet";
  return "Sonnet";
}

function claudeModelFullLabel(model: ClaudeModelId): string {
  return claudeModelOptions.find((option) => option.value === model)?.label ?? "default";
}

function effortLabel(effort: "low" | "medium" | "high" | "max"): string {
  return effortOptions.find((option) => option.value === effort)?.label ?? "高";
}

function sessionTitle(session: LocalSession): string {
  const fallback = session.cwd.split("/").filter(Boolean).at(-1) || `${session.provider} session`;
  const title = cleanSessionTitle(session.name?.trim() || session.preview || fallback);
  return title || fallback;
}

function sessionKey(session: LocalSession): string {
  return `${session.provider}:${session.id}`;
}

function sameSession(left: LocalSession, right: LocalSession): boolean {
  return left.id === right.id && left.provider === right.provider;
}

function sessionProjectName(session: LocalSession): string {
  return session.cwd.split("/").filter(Boolean).at(-1) || "未使用项目";
}

function sessionStatusText(session: LocalSession): string {
  if (session.running) return "运行中";
  if (session.unread) return "未读";
  if (session.archived) return "已归档";
  if (session.pinned) return "置顶";
  return session.provider === "codex" ? "Codex" : "Claude";
}

function sessionMatchesSearch(session: LocalSession, query: string): boolean {
  const searchable = [
    sessionTitle(session),
    sessionProjectName(session),
    session.cwd,
    session.preview,
    sessionStatusText(session),
    session.provider
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return query.split(/\s+/).every((part) => searchable.includes(part));
}

function findCompletedSession(sessions: LocalSession[], providerId: ProviderId, sessionId: string, promptText: string, completedAt: number): LocalSession | null {
  const exact = sessions.find((session) => session.id === sessionId && session.provider === providerId);
  if (exact) return exact;

  const normalizedPrompt = promptText.trim();
  if (!normalizedPrompt) return null;

  const recentWindowMs = 5 * 60 * 1000;
  return sessions
    .filter((session) => session.provider === providerId)
    .filter((session) => Math.abs(completedAt - session.updatedAt) < recentWindowMs)
    .filter((session) => session.preview.trim() === normalizedPrompt || sessionTitle(session).trim() === normalizedPrompt)
    .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null;
}

function sessionSortValue(session: LocalSession, sortMode: SidebarSortMode): number {
  return sortMode === "createdAt" ? session.createdAt : session.updatedAt;
}

function compareSessionsByTime(a: LocalSession, b: LocalSession, sortMode: SidebarSortMode): number {
  return sessionSortValue(b, sortMode) - sessionSortValue(a, sortMode);
}

function organizeSessions(sessions: LocalSession[], organizeMode: SidebarOrganizeMode, sortMode: SidebarSortMode): LocalSession[] {
  const sortedByTime = [...sessions].sort((a, b) => compareSessionsByTime(a, b, sortMode));
  if (organizeMode === "time") return sortedByTime;

  const groups = new Map<string, LocalSession[]>();
  for (const session of sortedByTime) {
    const projectName = sessionProjectName(session);
    groups.set(projectName, [...(groups.get(projectName) ?? []), session]);
  }

  const orderedGroups = [...groups.entries()].sort(([leftName, leftSessions], [rightName, rightSessions]) => {
    if (organizeMode === "recentProject") {
      return sessionSortValue(rightSessions[0], sortMode) - sessionSortValue(leftSessions[0], sortMode);
    }
    return leftName.localeCompare(rightName, "zh-Hans-CN");
  });

  return orderedGroups.flatMap(([, projectSessions]) => projectSessions);
}

function MarkdownContent({ className, onOpenFile, openTargetApp, showDocumentLinks = true, text }: MarkdownRenderOptions & { className?: string; text: string }) {
  const memoryCitations = extractMemoryCitations(text);
  const displayText = cleanDisplayText(stripMemoryCitations(text));
  const blocks = parseMarkdownBlocks(displayText);
  const documentLinks = showDocumentLinks ? extractDocumentLinks(displayText) : [];

  if (blocks.length === 0 && documentLinks.length === 0 && memoryCitations.length === 0) return null;

  return (
    <div className={className ?? "markdown-content"}>
      {blocks.map((block, index) => renderMarkdownBlock(block, index, { onOpenFile, openTargetApp, showDocumentLinks }))}
      {memoryCitations.length > 0 ? <MemoryCitationBlock entries={memoryCitations} /> : null}
      {documentLinks.length > 0 ? <DocumentLinkCards links={documentLinks} onOpenFile={onOpenFile} openTargetApp={openTargetApp} /> : null}
    </div>
  );
}

function MemoryCitationBlock({ entries }: { entries: MemoryCitationEntry[] }) {
  const [open, setOpen] = useState(false);
  if (entries.length === 0) return null;

  return (
    <div className={`memory-citation-block ${open ? "open" : ""}`}>
      <button className="memory-citation-toggle" type="button" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <span>{entries.length} 条记忆引用</span>
      </button>
      {open ? (
        <div className="memory-citation-list">
          {entries.map((entry, index) => (
            <div className="memory-citation-entry" key={`${entry.file}:${entry.range}:${index}`}>
              <p><strong>{entry.file}</strong>{entry.range ? <span>{entry.range} 行</span> : null}</p>
              {entry.note ? <small>{entry.note}</small> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function renderMarkdownBlock(block: MarkdownBlock, index: number, options: MarkdownRenderOptions): ReactNode {
  if (block.type === "code") {
    return (
      <div className="detail-message-card" key={index}>
        {block.language ? <div className="code-pill">{block.language}</div> : null}
        {options.onOpenFile ? (
          <button aria-label="复制代码" title="复制代码" type="button" onClick={() => copyToClipboard(block.code)}>
            <Clipboard size={15} />
          </button>
        ) : null}
        <pre>{block.code}</pre>
      </div>
    );
  }

  if (block.type === "list") {
    return (
      <ul key={index}>
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>{renderInlineText(item, options)}</li>
        ))}
      </ul>
    );
  }

  return <p key={index}>{renderInlineText(block.text, options)}</p>;
}

function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = text.split("\n");
  let paragraph: string[] = [];
  let listItems: string[] = [];
  let codeLines: string[] | null = null;
  let codeLanguage = "";

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push({ type: "paragraph", text: paragraph.join("\n").trim() });
    paragraph = [];
  };

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push({ type: "list", items: listItems });
    listItems = [];
  };

  for (const line of lines) {
    const fence = line.match(/^```\s*([^`]*)\s*$/);
    if (fence) {
      if (codeLines) {
        blocks.push({ type: "code", language: codeLanguage, code: codeLines.join("\n").replace(/\n+$/, "") });
        codeLines = null;
        codeLanguage = "";
      } else {
        flushParagraph();
        flushList();
        codeLines = [];
        codeLanguage = fence[1]?.trim() || "";
      }
      continue;
    }

    if (codeLines) {
      codeLines.push(line);
      continue;
    }

    const listMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      listItems.push(listMatch[1]);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  if (codeLines) {
    blocks.push({ type: "code", language: codeLanguage, code: codeLines.join("\n").replace(/\n+$/, "") });
  }
  flushParagraph();
  flushList();
  return blocks;
}

function renderInlineText(text: string, options: MarkdownRenderOptions = {}) {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`)|(\*\*([^*]+)\*\*)|\[\$([^\]]+)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text))) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    if (match[1]) {
      nodes.push(
        <code className="inline-code" key={`code-${match.index}`}>
          {match[1].slice(1, -1)}
        </code>
      );
    } else if (match[3]) {
      nodes.push(<strong key={`strong-${match.index}`}>{match[3]}</strong>);
    } else if (match[4]) {
      nodes.push(
        <span className="skill-ref" title={match[5]} key={`skill-${match.index}`}>
          <Box size={14} />
          {startCaseSkillName(match[4])}
        </span>
      );
    } else if (match[6]) {
      const target = match[7];
      const file = parseOpenableFileTarget(target);
      if (file && options.onOpenFile) {
        nodes.push(
          <button className="markdown-file-link" key={`link-${match.index}`} type="button" onClick={() => options.onOpenFile?.(file)} title={target}>
            <FileText size={14} />
            {match[6]}
            {file.line ? <span>(line {file.line})</span> : null}
          </button>
        );
      } else {
        nodes.push(
          <a key={`link-${match.index}`} href={target} title={target} onClick={(event) => event.preventDefault()}>
            {match[6]}
          </a>
        );
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function DocumentLinkCards({ links, onOpenFile, openTargetApp }: { links: DocumentLink[]; onOpenFile?: (file: OpenableFile) => void; openTargetApp?: OpenTargetAppId }) {
  const selectedTarget = openTargetOptions.find((option) => option.value === openTargetApp) ?? openTargetOptions[0];

  return (
    <div className="document-link-cards">
      {links.map((link) => (
        <div className="document-link-card" key={`${link.path}:${link.line || 0}`}>
          <span className="document-link-icon"><FileText size={20} /></span>
          <span className="document-link-meta">
            <strong>{link.name}</strong>
            <small>{link.extension ? `${link.extension.toUpperCase()} · 文档` : "文档"}</small>
          </span>
          {onOpenFile ? (
            <button type="button" title={`在 ${selectedTarget.label} 中打开 ${link.path}`} onClick={() => onOpenFile(link)}>
              打开 <ChevronDown size={14} />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function extractDocumentLinks(text: string): DocumentLink[] {
  const links = new Map<string, DocumentLink>();
  for (const match of text.matchAll(/\[([^\]]+\.(?:md|mdx|txt|json|yaml|yml|ts|tsx|js|jsx|go|py|rs))\]\(([^)]+)\)/gi)) {
    const target = parseOpenableFileTarget(match[2]);
    if (!target) continue;
    const name = shortFileLabel(target.path);
    const extension = name.includes(".") ? name.split(".").pop() || "" : "";
    const key = `${target.path}:${target.line || 0}`;
    if (!links.has(key)) links.set(key, { ...target, name, extension });
  }
  const ordered = [...links.values()];
  const markdownLinks = ordered.filter((link) => ["md", "mdx"].includes(link.extension.toLowerCase()));
  return markdownLinks.length > 0 ? markdownLinks : ordered.slice(0, 1);
}

function stripMemoryCitations(text: string): string {
  return text.replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g, "").trim();
}

function extractMemoryCitations(text: string): MemoryCitationEntry[] {
  const entries: MemoryCitationEntry[] = [];
  for (const blockMatch of text.matchAll(/<oai-mem-citation>[\s\S]*?<citation_entries>([\s\S]*?)<\/citation_entries>[\s\S]*?<\/oai-mem-citation>/g)) {
    const lines = blockMatch[1]
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      const [location, ...metadataParts] = line.split("|");
      const locationMatch = location.match(/^(.+?):(\d+(?:-\d+)?)$/);
      const file = locationMatch ? locationMatch[1] : location;
      const range = locationMatch ? locationMatch[2] : "";
      const metadata = metadataParts.join("|");
      const noteMatch = metadata.match(/note=\[([\s\S]*)\]$/);
      entries.push({ file, range, note: noteMatch ? noteMatch[1] : "" });
    }
  }
  return entries;
}

function parseOpenableFileTarget(target: string): OpenableFile | null {
  const trimmed = target.trim();
  if (/^https?:\/\//i.test(trimmed)) return null;
  const match = trimmed.match(/^(.+?)(?::(\d+))?(?::(\d+))?$/);
  if (!match) return null;
  const path = cleanOpenablePath(match[1]);
  if (!path || !/[/.]/.test(path)) return null;
  return {
    path,
    line: match[2] ? Number(match[2]) : undefined,
    column: match[3] ? Number(match[3]) : undefined
  };
}

function cleanDisplayText(text: string): string {
  return text
    .replace(/\[\$([^\]]+)\]\(([^)]+)\)/g, "[$$$1]($2)")
    .replace(/<command-message>[^<]*<\/command-message>\s*/g, "")
    .replace(/<command-name>\/?([^<]+)<\/command-name>\s*/g, "[$$$1](skill)\n")
    .replace(/<command-args>\s*([\s\S]*?)\s*<\/command-args>/g, "$1")
    .replace(/<image>[\s\S]*?<\/image>/gi, "")
    .replace(/::git-[a-z-]+\{[^}]*\}/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatAnswerText(text: string): ReactNode {
  return renderInlineText(cleanDisplayText(stripMemoryCitations(text)));
}

function startCaseSkillName(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => {
      if (part.toLowerCase() === "ui") return "UI";
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

function copyToClipboard(text: string) {
  void navigator.clipboard?.writeText(text);
}

function readStoredOpenTargetApp(): OpenTargetAppId {
  if (typeof window === "undefined") return "zed";
  const stored = window.localStorage.getItem(OPEN_TARGET_STORAGE_KEY);
  return isOpenTargetAppId(stored) ? stored : "zed";
}

function isOpenTargetAppId(value: unknown): value is OpenTargetAppId {
  return typeof value === "string" && openTargetOptions.some((option) => option.value === value);
}

function extractOpenableFiles(item: SessionItem): OpenableFile[] {
  const files = new Map<string, OpenableFile>();
  const text = [item.title, item.toolName, item.text, item.input, item.output].filter(Boolean).join("\n");

  const addFile = (rawPath: string, line?: number, column?: number) => {
    const cleanPath = cleanOpenablePath(rawPath);
    if (!cleanPath) return;
    const existing = files.get(cleanPath);
    if (existing?.line) return;
    files.set(cleanPath, { path: cleanPath, line, column });
  };

  const metadata = item.metadata || {};
  for (const key of ["path", "file", "filePath", "filepath"]) {
    const value = metadata[key];
    if (typeof value === "string") addFile(value);
  }

  for (const match of text.matchAll(/^\*\*\*\s+(?:Add|Update|Delete) File:\s+(.+)$/gm)) {
    addFile(match[1]);
  }

  for (const match of text.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) {
    addFile(match[2] || match[1]);
  }

  for (const match of text.matchAll(/(?:^|[\s"'`(])((?:~|\.{1,2}|\/)?[A-Za-z0-9_@.+\-/]+\.[A-Za-z0-9]+):(\d+)(?::(\d+))?/gm)) {
    addFile(match[1], Number(match[2]), match[3] ? Number(match[3]) : undefined);
  }

  return [...files.values()];
}

function cleanOpenablePath(rawPath: string): string {
  const path = rawPath.trim().replace(/^['"`]+|['"`,]+$/g, "").replace(/^[ab]\//, "");
  if (!path || path === "/dev/null" || /^https?:\/\//i.test(path)) return "";
  return path;
}

function shortFileLabel(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function formatClockTime(timestamp?: number): string {
  if (!timestamp) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(timestamp));
}

function formatDuration(startedAt?: number, completedAt?: number): string {
  if (!startedAt || !completedAt || completedAt < startedAt) return "";
  const totalSeconds = Math.max(1, Math.round((completedAt - startedAt) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

function groupToolStackEntries(items: SessionItem[]): ToolStackEntry[] {
  const entries: ToolStackEntry[] = [];
  let pendingTools: SessionItem[] = [];

  const flushPendingTools = () => {
    if (pendingTools.length >= TOOL_GROUP_COLLAPSE_THRESHOLD) {
      entries.push({
        type: "group",
        id: `${pendingTools[0].id}-tool-group-${pendingTools.length}`,
        items: pendingTools
      });
    } else {
      entries.push(...pendingTools.map((item): ToolStackEntry => ({ type: "item", item })));
    }
    pendingTools = [];
  };

  for (const item of items) {
    if (isCollapsibleToolItem(item)) {
      pendingTools.push(item);
      continue;
    }

    flushPendingTools();
    entries.push({ type: "item", item });
  }

  flushPendingTools();
  return entries;
}

function isCollapsibleToolItem(item: SessionItem): boolean {
  return item.kind === "tool" || item.kind === "command" || item.kind === "file_change" || item.kind === "subagent";
}

function toolGroupSummary(items: SessionItem[]): string {
  const commandCount = items.filter((item) => item.kind === "command").length;
  const fileChangeCount = items.filter((item) => item.kind === "file_change").length;
  const subagentCount = items.filter((item) => item.kind === "subagent").length;
  const otherCount = items.length - commandCount - fileChangeCount - subagentCount;
  const parts = [
    commandCount > 0 ? `${commandCount} 条命令` : "",
    fileChangeCount > 0 ? `${fileChangeCount} 个文件变更` : "",
    subagentCount > 0 ? `${subagentCount} 个子任务` : "",
    otherCount > 0 ? `${otherCount} 次工具调用` : ""
  ].filter(Boolean);

  return `已折叠 ${items.length} 条工具${parts.length > 0 ? `：${parts.join("、")}` : ""}`;
}

function toolGroupTimeRange(items: SessionItem[]): string {
  const timestamps = items.map((item) => item.timestamp).filter((timestamp): timestamp is number => Boolean(timestamp));
  if (timestamps.length === 0) return "";

  const first = formatClockTime(timestamps[0]);
  const last = formatClockTime(timestamps[timestamps.length - 1]);
  if (!first || first === last) return first;
  return `${first}-${last}`;
}

function toolGroupIcon(items: SessionItem[]): ReactNode {
  if (items.every((item) => item.kind === "command")) return <TerminalSquare size={15} />;
  if (items.every((item) => item.kind === "file_change")) return <Plus size={15} />;
  if (items.every((item) => item.kind === "subagent")) return <Bot size={15} />;
  if (items.some((item) => /search|grep|find/i.test(item.toolName || item.title))) return <Search size={15} />;
  return <Command size={15} />;
}

function toolTraceCompactTitle(item: SessionItem): string {
  const command = toolInputField(item.input, "cmd") || toolInputField(item.input, "command");
  if (item.kind === "command" && command) return command;
  if (item.kind === "command") return toolTraceSummary(item);
  if (item.kind === "file_change") return item.title || "文件变更";
  if (item.kind === "subagent") return item.agentName ? `子任务：${item.agentName}` : item.title || "子任务";

  const query = toolInputField(item.input, "query") || toolInputField(item.input, "q") || toolInputField(item.input, "pattern");
  if (/search|grep|find/i.test(item.toolName || item.title) && query) return `搜索 ${query}`;

  const path = toolInputField(item.input, "path") || toolInputField(item.input, "ref_id") || toolInputField(item.input, "file");
  if (/read|open|cat|sed/i.test(item.toolName || item.title) && path) return `读取 ${path}`;

  return item.title || toolTraceSummary(item);
}

function toolTraceCompactDetail(item: SessionItem): string {
  if (item.kind === "command") return item.output ? compactOutputPreview(item.output) : "";
  if (item.kind === "file_change") return compactOutputPreview(item.output || item.input || "");
  if (item.kind === "subagent") return compactOutputPreview(item.text || item.output || item.input || "");
  return compactOutputPreview(item.output || item.text || "");
}

function toolTraceCompactTooltip(item: SessionItem): string {
  return [toolTraceCompactTitle(item), toolTraceCompactDetail(item)].filter(Boolean).join("\n");
}

function toolInputField(input: string | undefined, key: string): string {
  if (!input) return "";
  try {
    const parsed = JSON.parse(input) as unknown;
    if (parsed && typeof parsed === "object" && key in parsed) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "string") return firstCompactLine(value);
      if (typeof value === "number" || typeof value === "boolean") return String(value);
    }
  } catch {
    return "";
  }
  return "";
}

function firstCompactLine(text: string | undefined): string {
  return (text || "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) || "";
}

function compactOutputPreview(text: string): string {
  const line = firstCompactLine(text);
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

function toolTraceIcon(item: SessionItem): ReactNode {
  if (item.kind === "command") return <TerminalSquare size={15} />;
  if (item.kind === "file_change") return <Plus size={15} />;
  if (item.kind === "reasoning") return <MoreHorizontal size={15} />;
  if (item.kind === "subagent") return <Bot size={15} />;
  if (/search|grep|find/i.test(item.toolName || item.title)) return <Search size={15} />;
  return <Command size={15} />;
}

function toolTraceSummary(item: SessionItem): string {
  const name = item.toolName || item.title;
  if (item.kind === "reasoning") return "推理";
  if (item.kind === "command") {
    return /output|write_stdin/i.test(name) ? "已读取命令输出" : "已运行 1 条命令";
  }
  if (item.kind === "file_change") return "已编辑文件";
  if (item.kind === "subagent") return item.agentName ? `已委派给 ${item.agentName}` : "已运行子智能体";
  if (/write_stdin|terminal output/i.test(name)) return "已读取命令输出";
  if (/get_app_state/i.test(name)) return "已检查应用窗口";
  if (/click/i.test(name)) return "已操作窗口";
  if (/search|grep|find/i.test(name)) return "已搜索";
  if (/read|open|cat|sed|rg/i.test(name)) return "已探索 1 个文件";
  return `已调用 ${item.title}`;
}

function statusCopy(status?: SessionItem["status"]): string {
  if (status === "failed") return "失败";
  if (status === "running") return "运行中";
  if (status === "pending") return "等待";
  return "完成";
}

function cleanSessionTitle(title: string): string {
  const withoutSkillRefs = title.replace(/\[\$[^\]]+\]\([^)]+\)\s*/g, "");
  const normalized = withoutSkillRefs.replace(/\s+/g, " ").trim();

  if (/electron/i.test(normalized) && /claude/i.test(normalized) && /codex/i.test(normalized)) {
    return "Build Electron Claude/Codex chat";
  }

  return normalized;
}

function formatRelativeTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天`;

  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function ensureCurrentProject(projects: ProjectInfo[], cwd: string): ProjectInfo[] {
  const currentProject = projectInfoFromPath(cwd);
  const hasCurrent = projects.some((project) => project.path === cwd || project.name === currentProject.name);
  return hasCurrent ? projects : [currentProject, ...projects];
}

function projectInfoFromPath(path: string): ProjectInfo {
  return {
    path,
    name: resolveProjectName(path)
  };
}

function isNoisyLiveStatus(text: string | undefined): boolean {
  const normalized = (text || "").trim();
  if (!normalized) return true;
  if (normalized === "skills/changed") return true;
  if (normalized.includes("ignoring interface.defaultPrompt")) return true;
  return normalized.startsWith("{") && normalized.endsWith("}");
}

type LegacyRendererAgentSettings = Partial<AgentSettings> & {
  env?: Partial<Record<ProviderId, unknown>>;
};

function normalizeRendererSettings(settings?: LegacyRendererAgentSettings | null): AgentSettings {
  return {
    launchProfiles: {
      claude: normalizeRendererLaunchProfilesWithLegacyEnv(settings, "claude"),
      codex: normalizeRendererLaunchProfilesWithLegacyEnv(settings, "codex")
    },
    shortcuts: normalizeRendererShortcuts(settings?.shortcuts)
  };
}

function normalizeRendererLaunchProfilesWithLegacyEnv(settings: LegacyRendererAgentSettings | null | undefined, provider: ProviderId): AgentLaunchProfile[] {
  const profiles = normalizeRendererLaunchProfiles(settings?.launchProfiles?.[provider], provider);
  if (profiles.length > 0) return profiles;

  const legacyEnv = normalizeRendererEnv(settings?.env?.[provider]);
  if (legacyEnv.length === 0) return [];

  return [createLegacyRendererProfile(provider, legacyEnv)];
}

function createLegacyRendererProfile(provider: ProviderId, env: AgentEnvironmentVariable[]): AgentLaunchProfile {
  return {
    id: `${provider}-default`,
    provider,
    name: `${provider === "claude" ? "Claude" : "Codex"} Default`,
    enabled: true,
    command: provider === "claude" ? "claude" : "",
    args: provider === "claude" ? "--teammate-mode in-process --dangerously-skip-permissions" : "",
    model: "",
    effort: undefined,
    env
  };
}

function normalizeRendererEnv(items: unknown): AgentEnvironmentVariable[] {
  if (!Array.isArray(items)) return [];

  return items
    .filter((item): item is AgentEnvironmentVariable => Boolean(item) && typeof item === "object" && "key" in item)
    .map((item) => ({
      key: typeof item.key === "string" ? item.key : "",
      value: typeof item.value === "string" ? item.value : "",
      enabled: item.enabled !== false
    }))
    .filter((item) => item.key.trim() || item.value.trim());
}

function normalizeRendererLaunchProfiles(items: unknown, provider: ProviderId): AgentLaunchProfile[] {
  if (!Array.isArray(items)) return [];

  return items
    .filter((item): item is Partial<AgentLaunchProfile> => Boolean(item) && typeof item === "object")
    .map((item, index) => ({
      id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `${provider}-${index + 1}`,
      provider,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : `${provider === "claude" ? "Claude" : "Codex"} ${index + 1}`,
      enabled: item.enabled !== false,
      command: typeof item.command === "string" ? item.command : "",
      args: typeof item.args === "string" ? item.args : "",
      model: typeof item.model === "string" ? item.model : "",
      effort: ["low", "medium", "high", "max"].includes(String(item.effort)) ? item.effort : undefined,
      env: normalizeRendererEnv(item.env)
    }));
}

function normalizeRendererShortcuts(items: unknown): AgentShortcutSettings {
  if (!items || typeof items !== "object" || Array.isArray(items)) return {};

  const shortcuts: AgentShortcutSettings = {};
  for (const [key, value] of Object.entries(items as Record<string, unknown>)) {
    const shortcutId = key.trim();
    if (!shortcutId) continue;
    if (!Array.isArray(value)) continue;

    shortcuts[shortcutId] = value
      .filter((item): item is string => typeof item === "string")
      .map(canonicalShortcut)
      .filter(Boolean);
  }

  return shortcuts;
}

function shortcutBindingsFor(settings: AgentSettings, definition: ShortcutDefinition): string[] {
  const savedBindings = settings.shortcuts[definition.id];
  return savedBindings ? savedBindings : definition.defaultBindings;
}

function shortcutBindingMatches(left: string, right: string): boolean {
  return canonicalShortcut(left) === canonicalShortcut(right);
}

const shortcutModifierOrder = ["Control", "Alt", "Shift", "Meta"] as const;

function normalizeShortcutKey(key: string): string {
  if (key === " ") return "Space";
  if (key === "Esc") return "Escape";
  if (key === "Return") return "Enter";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function canonicalShortcut(binding: string): string {
  const parts = binding
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  const modifiers = new Set<string>();
  const keys: string[] = [];

  for (const part of parts) {
    const normalized = normalizeShortcutKey(part);
    const modifier = shortcutModifierOrder.find((item) => item.toLowerCase() === normalized.toLowerCase());
    if (modifier) {
      modifiers.add(modifier);
    } else {
      keys.push(normalized);
    }
  }

  const orderedModifiers = shortcutModifierOrder.filter((modifier) => modifiers.has(modifier));
  return [...orderedModifiers, ...keys].join("+");
}

function keyboardEventToShortcut(event: KeyboardEvent | ReactKeyboardEvent<Element>): string | null {
  const key = normalizeShortcutKey(event.key);
  if (["Control", "Alt", "Shift", "Meta"].includes(key)) return null;

  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Control");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  parts.push(key);

  return canonicalShortcut(parts.join("+"));
}

function formatShortcut(binding: string): string {
  if (!binding) return "未指定";
  return canonicalShortcut(binding)
    .split("+")
    .map((part) => {
      if (part === "Meta") return "⌘";
      if (part === "Shift") return "⇧";
      if (part === "Alt") return "⌥";
      if (part === "Control") return "⌃";
      if (part === "Enter") return "↩";
      if (part === "Space") return "Space";
      return part;
    })
    .join("");
}

function isEditableShortcutTarget(target: Element | null, shortcut = ""): boolean {
  if (!target) return false;
  const editable = target.closest("input, textarea, [contenteditable='true']");
  if (!editable) return false;
  return !["Escape", "Meta+,", "Shift+Meta+/"].some((binding) => shortcutBindingMatches(binding, shortcut));
}

function SettingsView({
  activeSection,
  openTargetApp,
  settings,
  onBack,
  onSectionChange,
  onSettingsChange
}: {
  activeSection: SettingsSectionKey;
  openTargetApp: OpenTargetAppId;
  settings: AgentSettings;
  onBack: () => void;
  onSectionChange: (section: SettingsSectionKey) => void;
  onSettingsChange: (settings: AgentSettings) => void;
}) {
  const sidebarItems = [
    { key: "general", icon: Settings, label: "常规" },
    { key: "appearance", icon: Circle, label: "外观" },
    { key: "configuration", icon: Clock3, label: "配置" },
    { key: "personalization", icon: Gauge, label: "个性化" },
    { key: "shortcuts", icon: Command, label: "键盘快捷键" },
    { key: "mcp", icon: Box, label: "MCP 服务器" },
    { key: "hooks", icon: History, label: "钩子" },
    { key: "connections", icon: Search, label: "连接" },
    { key: "git", icon: GitBranch, label: "Git" },
    { key: "environment", icon: Laptop, label: "模型" },
    { key: "worktrees", icon: CornerUpRight, label: "工作树" },
    { key: "browser", icon: Bot, label: "浏览器" },
    { key: "archived", icon: Archive, label: "已归档对话" },
    { key: "usage", icon: Gauge, label: "使用情况和计费" }
  ] as const;
  const currentLabel = sidebarItems.find((item) => item.key === activeSection)?.label ?? "常规";

  return (
    <div className="settings-screen">
      <aside className="settings-sidebar">
        <button className="settings-back" type="button" onClick={onBack}>
          ← 返回应用
        </button>
        {sidebarItems.map(({ icon: Icon, key, label }) => (
          <button key={key} className={activeSection === key ? "selected" : ""} type="button" onClick={() => onSectionChange(key)}>
            <Icon size={18} />
            {label}
          </button>
        ))}
      </aside>

      <section className="settings-content">
        {activeSection === "general" ? <GeneralSettings openTargetApp={openTargetApp} /> : null}
        {activeSection === "shortcuts" ? <ShortcutSettings settings={settings} onSettingsChange={onSettingsChange} /> : null}
        {activeSection === "environment" ? <EnvironmentSettings initialSettings={settings} onSettingsChange={onSettingsChange} /> : null}
        {activeSection !== "general" && activeSection !== "shortcuts" && activeSection !== "environment" ? <PlaceholderSettings title={currentLabel} /> : null}
      </section>
    </div>
  );
}

function GeneralSettings({ openTargetApp }: { openTargetApp: OpenTargetAppId }) {
  const openTargetLabel = openTargetOptions.find((option) => option.value === openTargetApp)?.label ?? "Zed";

  return (
    <>
      <h2>常规</h2>
      <section className="settings-group no-card">
        <h3>工作模式</h3>
        <p>选择 Codex 显示多少技术细节</p>
        <div className="mode-cards">
          <button className="selected" type="button">
            <TerminalSquare size={20} />
            <span>
              <strong>适用于编程</strong>
              <small>更具技术性的回复和控制</small>
            </span>
            <span className="radio selected" />
          </button>
          <button type="button">
            <Bot size={20} />
            <span>
              <strong>适用于日常工作</strong>
              <small>同样强大，技术细节更少</small>
            </span>
            <span className="radio" />
          </button>
        </div>
      </section>

      <section className="settings-group">
        <h3>权限</h3>
        <SettingRow title="默认权限" description="默认情况下，Codex 可以读取并编辑其工作区中的文件。必要时，它可以请求额外的访问权限。" enabled />
        <SettingRow title="自动审查" description="Codex 可以读取和编辑其工作区中的文件。Codex 会自动审查额外访问权限请求。" enabled />
        <SettingRow title="完全访问权限" description="当 Codex 以完全访问权限运行时，无需你批准，即可编辑你的电脑上的任何文件并运行联网命令。" enabled />
      </section>

      <section className="settings-group">
        <h3>常规</h3>
        <SettingRow title="默认打开目标" description="默认打开文件和文件夹的位置" value={openTargetLabel} />
        <SettingRow title="语言" description="应用 UI 语言" value="自动检测" />
        <SettingRow title="在菜单栏中显示" description="关闭主窗口后，仍在 macOS 菜单栏中保留 Codex" enabled />
        <SettingRow title="运行时防止系统休眠" description="在 Codex 运行对话时，让电脑保持唤醒状态" enabled />
      </section>
    </>
  );
}

function ShortcutSettings({ settings, onSettingsChange }: { settings: AgentSettings; onSettingsChange: (settings: AgentSettings) => void }) {
  const [query, setQuery] = useState("");
  const [captureId, setCaptureId] = useState<string | null>(null);
  const [localSettings, setLocalSettings] = useState<AgentSettings>(() => normalizeRendererSettings(settings));

  useEffect(() => {
    setLocalSettings(normalizeRendererSettings(settings));
  }, [settings]);

  const filteredDefinitions = useMemo(() => {
    const searchTerm = query.trim().toLowerCase();
    if (!searchTerm) return shortcutDefinitions;

    return shortcutDefinitions.filter((definition) =>
      [definition.name, definition.description, ...shortcutBindingsFor(localSettings, definition).map(formatShortcut)].some((value) =>
        value.toLowerCase().includes(searchTerm)
      )
    );
  }, [localSettings, query]);

  const persistShortcuts = async (shortcuts: AgentShortcutSettings) => {
    const nextSettings = normalizeRendererSettings({ ...localSettings, shortcuts });
    setLocalSettings(nextSettings);
    onSettingsChange(nextSettings);
    if (!window.codingx.updateSettings) return;

    try {
      const saved = normalizeRendererSettings(await window.codingx.updateSettings(nextSettings));
      setLocalSettings(saved);
      onSettingsChange(saved);
    } catch {
      // Keep the optimistic value active for this window.
    }
  };

  const setShortcut = (definition: ShortcutDefinition, binding: string) => {
    void persistShortcuts({ ...localSettings.shortcuts, [definition.id]: [binding] });
    setCaptureId(null);
  };

  const clearShortcut = (definition: ShortcutDefinition) => {
    const nextShortcuts = { ...localSettings.shortcuts };
    if (Object.prototype.hasOwnProperty.call(nextShortcuts, definition.id)) {
      delete nextShortcuts[definition.id];
    } else {
      nextShortcuts[definition.id] = [];
    }
    void persistShortcuts(nextShortcuts);
  };

  const handleCaptureKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, definition: ShortcutDefinition) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setCaptureId(null);
      return;
    }

    const binding = keyboardEventToShortcut(event);
    if (binding) setShortcut(definition, binding);
  };

  return (
    <>
      <h2>键盘快捷键</h2>
      <section className="settings-group no-card shortcut-settings">
        <input
          className="shortcut-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索快捷键"
          spellCheck={false}
        />
        <div className="shortcut-table">
          <div className="shortcut-header">
            <span>命令</span>
            <span>按键绑定</span>
            <span />
          </div>
          {filteredDefinitions.map((definition) => {
            const bindings = shortcutBindingsFor(localSettings, definition);
            const displayBindings = bindings.length > 0 ? bindings : [""];
            const isCapturing = captureId === definition.id;

            return (
              <div className="shortcut-row" key={definition.id}>
                <span className="shortcut-command">
                  <strong>{definition.name}</strong>
                  <small>{definition.description}</small>
                </span>
                <span className="shortcut-bindings">
                  {isCapturing ? (
                    <>
                      <button className="shortcut-capture" type="button" autoFocus onKeyDown={(event) => handleCaptureKeyDown(event, definition)}>
                        按下快捷键
                      </button>
                      <button className="shortcut-cancel" type="button" onClick={() => setCaptureId(null)}>
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      {displayBindings.map((binding, index) => (
                        <span className={binding ? "shortcut-pill" : "shortcut-empty"} key={`${definition.id}-${binding || index}`}>
                          {binding ? formatShortcut(binding) : "未指定"}
                        </span>
                      ))}
                      <button className="shortcut-edit" type="button" aria-label={`修改 ${definition.name}`} onClick={() => setCaptureId(definition.id)}>
                        <Edit3 size={15} />
                      </button>
                    </>
                  )}
                </span>
                <button className="shortcut-trash" type="button" aria-label={`重置 ${definition.name}`} onClick={() => clearShortcut(definition)} disabled={isCapturing}>
                  <Trash2 size={15} />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

function EnvironmentSettings({
  initialSettings,
  onSettingsChange
}: {
  initialSettings: AgentSettings;
  onSettingsChange: (settings: AgentSettings) => void;
}) {
  const [settings, setSettings] = useState<AgentSettings>(() => normalizeRendererSettings(initialSettings));
  const [status, setStatus] = useState("配置保存在 ~/.coda/agent-settings.json");

  useEffect(() => {
    setSettings(normalizeRendererSettings(initialSettings));
  }, [initialSettings]);

  const addLaunchProfile = (provider: ProviderId) => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: [...current.launchProfiles[provider], createLaunchProfile(provider, current.launchProfiles[provider].length)]
      }
    }));
  };

  const updateLaunchProfile = (provider: ProviderId, profileId: string, patch: Partial<AgentLaunchProfile>) => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: current.launchProfiles[provider].map((profile) => (profile.id === profileId ? { ...profile, ...patch } : profile))
      }
    }));
  };

  const removeLaunchProfile = (provider: ProviderId, profileId: string) => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: current.launchProfiles[provider].filter((profile) => profile.id !== profileId)
      }
    }));
  };

  const addProfileEnv = (provider: ProviderId, profileId: string, key = "") => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: current.launchProfiles[provider].map((profile) =>
          profile.id === profileId ? { ...profile, env: [...profile.env, { key, value: "", enabled: true }] } : profile
        )
      }
    }));
  };

  const updateProfileEnv = (provider: ProviderId, profileId: string, index: number, patch: Partial<AgentEnvironmentVariable>) => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: current.launchProfiles[provider].map((profile) =>
          profile.id === profileId ? { ...profile, env: profile.env.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)) } : profile
        )
      }
    }));
  };

  const removeProfileEnv = (provider: ProviderId, profileId: string, index: number) => {
    setSettings((current) => ({
      ...current,
      launchProfiles: {
        ...current.launchProfiles,
        [provider]: current.launchProfiles[provider].map((profile) =>
          profile.id === profileId ? { ...profile, env: profile.env.filter((_, itemIndex) => itemIndex !== index) } : profile
        )
      }
    }));
  };

  const save = async () => {
    if (!window.codingx.updateSettings) {
      setStatus("当前 Electron preload 不支持设置接口，请重启应用。");
      return;
    }

    setStatus("正在保存...");
    try {
      const saved = normalizeRendererSettings(await window.codingx.updateSettings(settings));
      setSettings(saved);
      onSettingsChange(saved);
      setStatus("已保存。新的对话会使用这些启动配置。");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <h2>模型</h2>
      <section className="settings-group no-card env-intro">
        <h3>Agent 启动方式</h3>
        <p>每个启动方式包含命令、参数、模型、effort 和专属环境变量；模型选择器中可以直接选择不同的 Claude 或 Codex profile。</p>
        <div className="env-toolbar">
          <span>{status}</span>
          <button type="button" onClick={save}>
            保存
          </button>
        </div>
      </section>

      <LaunchProfileProviderCard
        provider="claude"
        title="Claude 启动方式"
        description="每个 profile 可以配置命令、Claude Code 参数、模型、effort 和专属环境变量。"
        profiles={settings.launchProfiles.claude}
        envExamples={["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_MODEL"]}
        onAddProfile={addLaunchProfile}
        onRemoveProfile={removeLaunchProfile}
        onUpdateProfile={updateLaunchProfile}
        onAddEnv={addProfileEnv}
        onRemoveEnv={removeProfileEnv}
        onUpdateEnv={updateProfileEnv}
      />
      <LaunchProfileProviderCard
        provider="codex"
        title="Codex 启动方式"
        description="每个 profile 可以配置 codex 命令、app-server 前置参数、模型、effort 和专属环境变量。"
        profiles={settings.launchProfiles.codex}
        envExamples={["OPENAI_BASE_URL", "OPENAI_API_KEY", "CODEX_HOME"]}
        onAddProfile={addLaunchProfile}
        onRemoveProfile={removeLaunchProfile}
        onUpdateProfile={updateLaunchProfile}
        onAddEnv={addProfileEnv}
        onRemoveEnv={removeProfileEnv}
        onUpdateEnv={updateProfileEnv}
      />
    </>
  );
}

function LaunchProfileProviderCard({
  description,
  envExamples,
  profiles,
  provider,
  title,
  onAddEnv,
  onAddProfile,
  onRemoveEnv,
  onRemoveProfile,
  onUpdateEnv,
  onUpdateProfile
}: {
  description: string;
  envExamples: string[];
  profiles: AgentLaunchProfile[];
  provider: ProviderId;
  title: string;
  onAddEnv: (provider: ProviderId, profileId: string, key?: string) => void;
  onAddProfile: (provider: ProviderId) => void;
  onRemoveEnv: (provider: ProviderId, profileId: string, index: number) => void;
  onRemoveProfile: (provider: ProviderId, profileId: string) => void;
  onUpdateEnv: (provider: ProviderId, profileId: string, index: number, patch: Partial<AgentEnvironmentVariable>) => void;
  onUpdateProfile: (provider: ProviderId, profileId: string, patch: Partial<AgentLaunchProfile>) => void;
}) {
  return (
    <section className="settings-group launch-profile-group">
      <div className="env-card-header">
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <button type="button" onClick={() => onAddProfile(provider)}>
          <Plus size={16} />
          添加启动方式
        </button>
      </div>
      <div className="launch-profile-list">
        {profiles.length === 0 ? <p>暂无启动方式；未选择 profile 时会使用默认本地启动。</p> : null}
        {profiles.map((profile) => (
          <section className="launch-profile" key={profile.id}>
            <div className="launch-profile-main">
              <button className={`switch ${profile.enabled ? "on" : ""}`} aria-label={`${profile.name} enabled`} type="button" onClick={() => onUpdateProfile(provider, profile.id, { enabled: !profile.enabled })}>
                <span />
              </button>
              <input aria-label="启动方式名称" value={profile.name} onChange={(event) => onUpdateProfile(provider, profile.id, { name: event.target.value })} placeholder={`${provider === "claude" ? "Claude" : "Codex"} profile`} />
              <input aria-label="命令" value={profile.command || ""} onChange={(event) => onUpdateProfile(provider, profile.id, { command: event.target.value })} placeholder={provider === "claude" ? "claude" : "node_modules/.bin/codex"} spellCheck={false} />
              <button className="env-remove" type="button" onClick={() => onRemoveProfile(provider, profile.id)}>
                删除
              </button>
            </div>
            <div className="launch-profile-options">
              <input aria-label="启动参数" value={profile.args || ""} onChange={(event) => onUpdateProfile(provider, profile.id, { args: event.target.value })} placeholder={provider === "claude" ? "--teammate-mode in-process --dangerously-skip-permissions" : "额外参数，会放在 app-server 之前"} spellCheck={false} />
              <input aria-label="模型" value={profile.model || ""} onChange={(event) => onUpdateProfile(provider, profile.id, { model: event.target.value })} placeholder={provider === "claude" ? "ANTHROPIC_MODEL 或 Claude model" : "gpt-5.5"} spellCheck={false} />
              <select aria-label="effort" value={profile.effort || ""} onChange={(event) => onUpdateProfile(provider, profile.id, { effort: event.target.value ? (event.target.value as AgentLaunchProfile["effort"]) : undefined })}>
                <option value="">默认 effort</option>
                {effortOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="env-examples launch-profile-examples">
              {envExamples.map((example) => (
                <button key={example} type="button" onClick={() => onAddEnv(provider, profile.id, example)}>
                  {example}
                </button>
              ))}
              <button type="button" onClick={() => onAddEnv(provider, profile.id)}>
                自定义变量
              </button>
            </div>
            <div className="env-table launch-profile-env-table">
              {profile.env.length === 0 ? <p>暂无专属环境变量</p> : null}
              {profile.env.map((variable, index) => (
                <div className="env-row" key={`${profile.id}-${index}`}>
                  <button className={`switch ${variable.enabled ? "on" : ""}`} aria-label={`${variable.key || profile.name} enabled`} type="button" onClick={() => onUpdateEnv(provider, profile.id, index, { enabled: !variable.enabled })}>
                    <span />
                  </button>
                  <input aria-label="变量名" value={variable.key} onChange={(event) => onUpdateEnv(provider, profile.id, index, { key: event.target.value })} placeholder="KEY" />
                  <input
                    aria-label="变量值"
                    type={isSecretEnvKey(variable.key) ? "password" : "text"}
                    value={variable.value}
                    onChange={(event) => onUpdateEnv(provider, profile.id, index, { value: event.target.value })}
                    placeholder="value"
                    spellCheck={false}
                  />
                  <button className="env-remove" type="button" onClick={() => onRemoveEnv(provider, profile.id, index)}>
                    删除
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

function createLaunchProfile(provider: ProviderId, index: number): AgentLaunchProfile {
  return {
    id: `${provider}-${Date.now().toString(36)}-${index + 1}`,
    provider,
    name: `${provider === "claude" ? "Claude" : "Codex"} ${index + 1}`,
    enabled: true,
    command: provider === "claude" ? "claude" : "",
    args: provider === "claude" ? "--teammate-mode in-process --dangerously-skip-permissions" : "",
    model: "",
    effort: undefined,
    env: []
  };
}

function PlaceholderSettings({ title }: { title: string }) {
  return (
    <>
      <h2>{title}</h2>
      <section className="settings-group">
        <SettingRow title="即将支持" description="此页面的详细设置还没有接入。" value="-" />
      </section>
    </>
  );
}

function isSecretEnvKey(key: string): boolean {
  return /(TOKEN|KEY|SECRET|PASSWORD|AUTH)/i.test(key);
}

function SettingRow({ title, description, enabled, value }: { title: string; description: string; enabled?: boolean; value?: string }) {
  return (
    <div className="setting-row">
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      {value ? (
        <button className="select-value" type="button">
          {value}
          <ChevronDown size={15} />
        </button>
      ) : (
        <button className={`switch ${enabled ? "on" : ""}`} aria-label={title} type="button">
          <span />
        </button>
      )}
    </div>
  );
}
