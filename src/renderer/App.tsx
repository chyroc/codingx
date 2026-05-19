import { memo, type FormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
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
  Zap
} from "lucide-react";
import type { AgentEnvironmentVariable, AgentMessage, AgentPermissionMode, AgentRunMode, AgentSettings, BranchInfo, BranchSelectionMode, ChatChunk, LocalSession, ProjectInfo, ProviderId, SessionItem, SessionStatePatch, SessionTranscript, SessionTurn } from "../shared/agent";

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
type LiveActivity = {
  phase: "thinking" | "tool";
  text: string;
  updatedAt: number;
};
type SessionMenuAnchor = {
  session: LocalSession;
  x: number;
  y: number;
};

const SIDEBAR_WIDTH_STORAGE_KEY = "codingx:sidebar-width";
const SIDEBAR_DEFAULT_WIDTH = 348;
const SIDEBAR_MIN_WIDTH = 260;
const SIDEBAR_MAX_WIDTH = 520;

function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

function readStoredSidebarWidth(): number {
  if (typeof window === "undefined") return SIDEBAR_DEFAULT_WIDTH;

  const storedWidth = Number(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
  return Number.isFinite(storedWidth) ? clampSidebarWidth(storedWidth) : SIDEBAR_DEFAULT_WIDTH;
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
  { value: "default", label: "default" },
  { value: "sonnet", label: "sonnet" },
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

export function App() {
  const [provider, setProvider] = useState<ProviderId>("codex");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [liveActivity, setLiveActivity] = useState<LiveActivity | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [cwd, setCwd] = useState("");
  const [codexModel, setCodexModel] = useState<CodexModelId>("gpt-5.5");
  const [codexSpeed, setCodexSpeed] = useState<CodexSpeed>("fast");
  const [claudeModel, setClaudeModel] = useState<ClaudeModelId>("default");
  const [claudeFast, setClaudeFast] = useState(false);
  const [effort, setEffort] = useState<"low" | "medium" | "high" | "max">("high");
  const [permissionMode, setPermissionMode] = useState<AgentPermissionMode>("full");
  const [runMode, setRunMode] = useState<AgentRunMode>("local");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [permissionMenuOpen, setPermissionMenuOpen] = useState(false);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);
  const [sessionMenu, setSessionMenu] = useState<SessionMenuAnchor | null>(null);
  const [renameSessionTarget, setRenameSessionTarget] = useState<LocalSession | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessions, setSessions] = useState<LocalSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [selectedSession, setSelectedSession] = useState<LocalSession | null>(null);
  const [selectedTranscript, setSelectedTranscript] = useState<SessionTranscript | null>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [detailPanelOpen, setDetailPanelOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [branchName, setBranchName] = useState("master");
  const [branchRef, setBranchRef] = useState("master");
  const [branchMode, setBranchMode] = useState<BranchSelectionMode>("clean");
  const [branchesLoading, setBranchesLoading] = useState(false);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const transcriptCacheRef = useRef(new Map<string, SessionTranscript | null>());
  const liveToolCountRef = useRef(0);
  const selectedSessionRef = useRef<LocalSession | null>(null);
  const isRunningRef = useRef(false);
  const foregroundChunkSessionRef = useRef<{ id: string; provider: ProviderId } | null>(null);
  const runningSessionKeysRef = useRef(new Set<string>());
  const unreadSessionKeysRef = useRef(new Set<string>());

  const activeProvider = providerCopy[provider];
  const compactCwd = cwd.split("/").filter(Boolean).at(-1) || "codingx";
  const projectOptions = useMemo(() => ensureCurrentProject(projects, cwd), [cwd, projects]);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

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
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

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

    setSelectedTranscript(null);
    setTranscriptLoading(true);

    if (transcriptCacheRef.current.has(cacheKey)) {
      const cachedTranscript = transcriptCacheRef.current.get(cacheKey) ?? null;
      const frame = requestAnimationFrame(() => {
        if (!active) return;
        setSelectedTranscript(cachedTranscript);
        setTranscriptLoading(false);
      });
      return () => {
        active = false;
        cancelAnimationFrame(frame);
      };
    }

    void loadSessionTranscript(session.id, session.provider)
      .then((transcript) => {
        transcriptCacheRef.current.set(cacheKey, transcript);
        if (active) setSelectedTranscript(transcript);
      })
      .catch(() => {
        transcriptCacheRef.current.set(cacheKey, null);
        if (active) setSelectedTranscript(null);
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

  function openSettings() {
    setSidebarMenuOpen(false);
    setSessionMenu(null);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setBranchMenuOpen(false);
    setProviderMenuOpen(false);
    setPermissionMenuOpen(false);
    setSettingsOpen(true);
  }

  function selectSession(session: LocalSession) {
    setSelectedSession(session);
    setMessages([]);
    setLiveActivity(null);
    setProvider(session.provider);
    if (session.cwd) setCwd(session.cwd);
    setDetailPanelOpen(false);
    setSidebarMenuOpen(false);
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
    setPrompt("");
    setSidebarMenuOpen(false);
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
    if (!updateSessionState) {
      setSessions((current) => current.map((item) => (sameSession(item, session) ? { ...item, ...patch } : item)));
      setSelectedSession((current) => (current && sameSession(current, session) ? { ...current, ...patch } : current));
      return;
    }

    const nextSessions = await updateSessionState(session.id, session.provider, patch);
    applySessionList(nextSessions);
    if (typeof patch.name === "string") {
      const nextTitle = patch.name;
      transcriptCacheRef.current.delete(sessionKey(session));
      setSelectedTranscript((current) => (current?.id === session.id && current.provider === session.provider ? { ...current, title: nextTitle } : current));
    }
  }

  async function updateSessionStateById(providerId: ProviderId, sessionId: string, patch: SessionStatePatch) {
    const updateSessionState = window.codingx?.updateSessionState;
    if (!updateSessionState) return;

    const nextSessions = await updateSessionState(sessionId, providerId, patch);
    applySessionList(nextSessions);
  }

  function placeSessionMenu(session: LocalSession, x: number, y: number) {
    setSessionMenu({
      session,
      x: Math.max(8, Math.min(x, window.innerWidth - 230)),
      y: Math.max(8, Math.min(y, window.innerHeight - 360))
    });
    setSidebarMenuOpen(false);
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
        <SettingsView onBack={() => setSettingsOpen(false)} />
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

    if (!runningSessionKeysRef.current.has(chunkKey) || (!isVisibleSession && !unreadSessionKeysRef.current.has(chunkKey))) {
      runningSessionKeysRef.current.add(chunkKey);
      if (!isVisibleSession) {
        unreadSessionKeysRef.current.add(chunkKey);
      }
      void updateSessionStateById(chunk.provider, chunk.sessionId, { running: true, ...(isVisibleSession ? {} : { unread: true }) });
    }

    if (chunk.kind === "status") {
      if (!isNoisyLiveStatus(chunk.text)) {
        setLiveActivity((current) => current ?? { phase: "thinking", text: "正在思考", updatedAt: Date.now() });
      }
      return;
    }

    if (chunk.kind === "tool") {
      liveToolCountRef.current += 1;
      setLiveActivity({
        phase: "tool",
        text: `已运行 ${liveToolCountRef.current} 条命令`,
        updatedAt: Date.now()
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
    if (!text || isRunning) return;
    const activeSessionAtSubmit = selectedSession;
    const activeSessionKeyAtSubmit = activeSessionAtSubmit ? sessionKey(activeSessionAtSubmit) : null;

    setPrompt("");
    setIsRunning(true);
    isRunningRef.current = true;
    foregroundChunkSessionRef.current = activeSessionAtSubmit ? { id: activeSessionAtSubmit.id, provider: activeSessionAtSubmit.provider } : null;
    if (activeSessionAtSubmit) {
      runningSessionKeysRef.current.add(activeSessionKeyAtSubmit!);
      unreadSessionKeysRef.current.delete(activeSessionKeyAtSubmit!);
      await updateLocalSessionState(activeSessionAtSubmit, { running: true, unread: false });
    }
    liveToolCountRef.current = 0;
    setLiveActivity({ phase: "thinking", text: "正在思考", updatedAt: Date.now() });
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
        content: text,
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
        cwd,
        model: requestModel(provider, codexModel, claudeModel),
        effort,
        permissionMode,
        runMode,
        branch: branchRef,
        branchMode,
        sessionId: activeSessionAtSubmit?.id
      });
      if (window.codingx.scanLocalSessions) {
        const nextSessions = await window.codingx.scanLocalSessions({ limit: 50 });
        applySessionList(nextSessions);
        const completedSession = nextSessions.find((session) => session.id === result.sessionId && session.provider === result.provider);
        if (completedSession) {
          runningSessionKeysRef.current.delete(sessionKey(completedSession));
          unreadSessionKeysRef.current.delete(sessionKey(completedSession));
          await updateLocalSessionState(completedSession, { running: false, unread: false });
          if (!activeSessionAtSubmit) {
            setSelectedSession(completedSession);
          }
        }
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
    <main className={`codex-shell ${sidebarResizing ? "resizing-sidebar" : ""}`}>
      <Sidebar
        activeSessionKey={selectedSession ? sessionKey(selectedSession) : null}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        sidebarResizing={sidebarResizing}
        sidebarMenuOpen={sidebarMenuOpen}
        sidebarWidth={sidebarWidth}
        onConversationSelect={selectSession}
        onSessionMenuOpen={openSessionMenu}
        onSessionPatch={(session, patch) => void updateLocalSessionState(session, patch)}
        onNewChat={startNewChat}
        onOpenSettings={openSettings}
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

      <section className="workspace">
        <TopBar
          detailsOpen={detailPanelOpen}
          provider={provider}
          onDetailsToggle={() => setDetailPanelOpen((open) => !open)}
          onProviderChange={setProvider}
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
                provider={provider}
                providerMenuOpen={providerMenuOpen}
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
                submit={submit}
                title={sessionTitle(selectedSession)}
                detailPanelOpen={detailPanelOpen}
                transcript={selectedTranscript}
                transcriptLoading={transcriptLoading}
                liveActivity={liveActivity}
                liveMessages={messages}
                selectedSession={selectedSession}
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
                  provider={provider}
                  providerMenuOpen={providerMenuOpen}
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
                  submit={submit}
                />
              </div>
            ) : (
              <div className="conversation-layout">
                <div ref={transcriptRef} className="transcript">
                  {messages.map((message) => (
                    <MessageBubble key={message.id} message={message} />
                  ))}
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
                  provider={provider}
                  providerMenuOpen={providerMenuOpen}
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

function Sidebar({
  activeSessionKey,
  onConversationSelect,
  onSessionMenuOpen,
  onSessionPatch,
  sessions,
  sessionsLoading,
  sidebarResizing,
  sidebarMenuOpen,
  sidebarWidth,
  onOpenSettings,
  onNewChat,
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
  sidebarResizing: boolean;
  sidebarMenuOpen: boolean;
  sidebarWidth: number;
  onNewChat: () => void;
  onOpenSettings: () => void;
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
    () => sessions.filter((session) => !archivedSessionKeys.has(sessionKey(session))),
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

  return (
    <aside className="codex-sidebar" style={{ width: sidebarWidth, flexBasis: sidebarWidth }}>
      <div className="window-lights" aria-hidden="true">
        <PanelLeft size={15} />
        <span className="history-arrows">←</span>
        <span className="history-arrows muted">→</span>
      </div>

      <nav className="primary-nav" aria-label="Primary">
        <button type="button" onClick={onNewChat}>
          <Edit3 size={18} />
          新对话
        </button>
        <button type="button">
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
      {item.pinned ? (
        <button
          aria-label="取消置顶"
          className="conversation-pin-button"
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onPatch(item, { pinned: false });
          }}
        >
          <Pin size={12} />
        </button>
      ) : null}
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
      <button type="button" disabled>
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

function TopBar({
  detailsOpen,
  provider,
  onDetailsToggle,
  onProviderChange
}: {
  detailsOpen: boolean;
  provider: ProviderId;
  onDetailsToggle: () => void;
  onProviderChange: (provider: ProviderId) => void;
}) {
  return (
    <header className="topbar">
      <div className="topbar-title" />
      <div className="topbar-actions">
        <button className="icon-button subtle" aria-label="Run" type="button">
          <Play size={16} />
        </button>
        <button className="model-switch" type="button" onClick={() => onProviderChange(provider === "codex" ? "claude" : "codex")}>
          <span className="model-glyph">
            <Code2 size={14} />
          </span>
          <ChevronDown size={14} />
        </button>
        <button className="icon-button" aria-label="Terminal" type="button">
          <TerminalSquare size={16} />
        </button>
        <button className={`icon-button ${detailsOpen ? "active" : ""}`} aria-label="Conversation details" type="button" onClick={onDetailsToggle}>
          <Info size={16} />
        </button>
        <button className="icon-button" aria-label="Sidebar" type="button">
          <PanelLeft size={16} />
        </button>
      </div>
    </header>
  );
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
  provider,
  providerMenuOpen,
  setBranchMenuOpen,
  setClaudeFast,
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
  provider: ProviderId;
  providerMenuOpen: boolean;
  setBranchMenuOpen: (open: boolean) => void;
  setClaudeFast: (fast: boolean) => void;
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
  submit: (event?: FormEvent) => void;
  compact?: boolean;
}) {
  const [modelSubmenu, setModelSubmenu] = useState<ModelSubmenu>(null);
  const displayModel = provider === "codex" ? codexModelLabel(codexModel) : claudeModelLabel(claudeModel);
  const displayEffort = effortLabel(effort);
  const permissionOption = permissionOptions.find((option) => option.value === permissionMode) ?? permissionOptions[2];
  const runModeOption = runModeOptions.find((option) => option.value === runMode) ?? runModeOptions[0];

  useEffect(() => {
    if (!providerMenuOpen) setModelSubmenu(null);
  }, [providerMenuOpen]);

  return (
    <form className={`codex-composer ${compact ? "compact-composer" : ""}`} onSubmit={submit}>
      <textarea
        aria-label="Message prompt"
        placeholder={compact ? "要求后续变更" : "可向 Codex 询问任何事。输入 @ 使用插件或提及文件"}
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
      />

      <div className="composer-controls">
        <div className="composer-left-controls">
          <button className="plain-plus" aria-label="Attach" type="button">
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
            <Zap size={14} />
            {displayModel}
            <span className="model-effort-inline">{displayEffort}</span>
            <ChevronDown size={13} />
          </button>
          <button className="round-action ghost" aria-label="Voice" type="button">
            <Mic size={17} />
          </button>
          <button className="round-action send" aria-label="Send Message" disabled={!prompt.trim() || isRunning} type="submit">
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
          claudeModel={claudeModel}
          codexModel={codexModel}
          codexSpeed={codexSpeed}
          effort={effort}
          provider={provider}
          onProviderChange={onProviderChange}
          onSelectClaudeFast={setClaudeFast}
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
  claudeModel,
  codexModel,
  codexSpeed,
  effort,
  provider,
  onProviderChange,
  onSelectClaudeFast,
  onSelectClaudeModel,
  onSelectCodexModel,
  onSelectCodexSpeed,
  onSelectEffort,
  onSubmenuChange
}: {
  activeSubmenu: ModelSubmenu;
  claudeFast: boolean;
  claudeModel: ClaudeModelId;
  codexModel: CodexModelId;
  codexSpeed: CodexSpeed;
  effort: "low" | "medium" | "high" | "max";
  provider: ProviderId;
  onProviderChange: (provider: ProviderId) => void;
  onSelectClaudeFast: (fast: boolean) => void;
  onSelectClaudeModel: (model: ClaudeModelId) => void;
  onSelectCodexModel: (model: CodexModelId) => void;
  onSelectCodexSpeed: (speed: CodexSpeed) => void;
  onSelectEffort: (effort: "low" | "medium" | "high" | "max") => void;
  onSubmenuChange: (submenu: ModelSubmenu) => void;
}) {
  const providerSubmenu = provider === "codex" ? "codexModel" : "claudeModel";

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
        <button
          className={activeSubmenu === providerSubmenu ? "active" : ""}
          type="button"
          onClick={() => onSubmenuChange(activeSubmenu === providerSubmenu ? null : providerSubmenu)}
          onMouseEnter={() => onSubmenuChange(providerSubmenu)}
        >
          {provider === "codex" ? <Zap size={16} /> : <Bot size={16} />}
          <span>{provider === "codex" ? codexModelFullLabel(codexModel) : claudeModelLabel(claudeModel)}</span>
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
            <span className="menu-copy">
              <strong>Fast</strong>
              <small>{claudeFast ? "已开启，更快响应" : "关闭，常规响应"}</small>
            </span>
            {claudeFast ? <Check size={16} /> : null}
          </button>
        )}
      </div>

      {activeSubmenu === "codexModel" ? (
        <div className="floating-menu model-submenu codex-model-submenu">
          <p className="menu-kicker">模型</p>
          {codexModelOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => onSelectCodexModel(option.value)}>
              <Zap size={16} />
              <span>{option.label}</span>
              {codexModel === option.value ? <Check size={16} /> : null}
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
            <button key={option.value} type="button" onClick={() => onSelectClaudeModel(option.value)}>
              <Bot size={16} />
              <span>{option.label}</span>
              {claudeModel === option.value ? <Check size={16} /> : null}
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
  provider,
  providerMenuOpen,
  setBranchMenuOpen,
  setClaudeFast,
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
  submit,
  title,
  detailPanelOpen,
  transcript,
  transcriptLoading,
  liveActivity,
  liveMessages,
  selectedSession,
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
  provider: ProviderId;
  providerMenuOpen: boolean;
  setBranchMenuOpen: (open: boolean) => void;
  setClaudeFast: (fast: boolean) => void;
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
  submit: (event?: FormEvent) => void;
  title: string;
  detailPanelOpen: boolean;
  transcript: SessionTranscript | null;
  transcriptLoading: boolean;
  liveActivity: LiveActivity | null;
  liveMessages: AgentMessage[];
  selectedSession: LocalSession | null;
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
    const frame = requestAnimationFrame(() => scrollToLatest("smooth"));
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
        {transcriptLoading ? <p className="detail-empty-state">正在读取本地 session...</p> : null}
        {!transcriptLoading && turns.length === 0 ? <p className="detail-empty-state">这个 session 暂时没有可渲染的消息。</p> : null}
        {turns.map((turn) => (
          <SessionTurnView key={turn.id} turn={turn} />
        ))}
        {liveMessages.length > 0 ? (
          <section className="detail-live-messages">
            {liveMessages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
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
          provider={provider}
          providerMenuOpen={providerMenuOpen}
          setBranchMenuOpen={setBranchMenuOpen}
          setClaudeFast={setClaudeFast}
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
          submit={submit}
          compact
        />
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: AgentMessage }) {
  const isUser = message.role === "user";
  const isError = message.status === "error";

  return (
    <article className={`message-bubble ${isUser ? "user" : "assistant"} ${isError ? "error" : ""}`}>
      <p>{message.content}</p>
      {message.status === "streaming" ? <span className="streaming-dot">处理中</span> : null}
    </article>
  );
}

function LiveRunActivity({ activity }: { activity: LiveActivity }) {
  return (
    <div className={`live-run-status ${activity.phase}`}>
      {activity.phase === "tool" ? <TerminalSquare size={15} /> : null}
      <span>{activity.text}</span>
    </div>
  );
}

const SessionTurnView = memo(function SessionTurnView({ turn }: { turn: SessionTurn }) {
  const toolItems = turn.items.filter((item) => item.kind !== "assistant");
  const finalAnswer = turn.finalAnswer || turn.items.find((item) => item.kind === "assistant")?.text || "";
  const completed = turn.status === "completed" && Boolean(finalAnswer);
  const duration = formatDuration(turn.startedAt, turn.completedAt);
  const userText = cleanDisplayText(turn.userText);
  const answerTime = formatClockTime(turn.completedAt || turn.startedAt);
  const [toolsOpen, setToolsOpen] = useState(!completed);

  useEffect(() => {
    setToolsOpen(!completed);
  }, [turn.id, completed]);

  return (
    <article className="session-turn">
      <div className="user-query-row">
        <div className="user-query-bubble">{renderInlineText(userText)}</div>
      </div>

      {toolItems.length > 0 ? (
        <details className="turn-tools" open={toolsOpen} onToggle={(event) => setToolsOpen(event.currentTarget.open)}>
          <summary>
            <span>{completed ? `已处理 ${duration}` : "处理中"}</span>
            <ChevronDown size={15} />
          </summary>
          {toolsOpen ? (
            <div className="tool-stack">
              {toolItems.map((item) => (
                <ToolTraceItem key={item.id} item={item} />
              ))}
            </div>
          ) : null}
        </details>
      ) : !completed ? (
        <div className="turn-divider"><span>{completed ? `已处理 ${duration}` : "处理中"}</span></div>
      ) : null}

      {finalAnswer ? (
        <section className="assistant-answer-block">
          <div className="assistant-answer-text">{formatAnswerText(finalAnswer)}</div>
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

const ToolTraceItem = memo(function ToolTraceItem({ item }: { item: SessionItem }) {
  const hasBody = Boolean(item.text || item.input || item.output);
  const isNarration = (item.kind === "reasoning" || item.kind === "system") && item.text && !item.input && !item.output;
  const timestamp = formatClockTime(item.timestamp);

  if (isNarration) {
    return (
      <div className="tool-trace-text">
        {formatAnswerText(item.text || "")}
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

  if (!hasBody) {
    return (
      <div className={`tool-trace-item tool-trace-static ${item.status === "failed" ? "failed" : ""}`}>
        <div className="tool-trace-summary">
          {line}
          <span className="tool-trace-spacer" />
        </div>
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
        {item.text ? <div className="tool-trace-body-text">{formatAnswerText(item.text)}</div> : null}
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

function preferredBranch(branches: BranchInfo[]): BranchInfo | null {
  return branches.find((branch) => branch.current && (branch.mode || "clean") === "clean") ?? branches.find((branch) => (branch.mode || "clean") === "clean") ?? branches[0] ?? null;
}

function branchMatchesQuery(branch: BranchInfo, query: string): boolean {
  if (!query) return true;
  const ref = branch.ref || branch.name;
  return [branch.name, ref, branch.remote ? `origin/${branch.name}` : ""].some((value) => value.toLowerCase().includes(query));
}

function codexModelLabel(model: CodexModelId): string {
  return model === "gpt-5.4" ? "5.4" : "5.5";
}

function codexModelFullLabel(model: CodexModelId): string {
  return codexModelOptions.find((option) => option.value === model)?.label ?? "GPT-5.5";
}

function claudeModelLabel(model: ClaudeModelId): string {
  if (model === "sonnet-1m") return "Sonnet 1M";
  if (model === "opus-1m") return "Opus 1M";
  if (model === "haiku") return "Haiku";
  if (model === "sonnet") return "Sonnet";
  return "Claude";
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

function formatAnswerText(text: string) {
  const displayText = cleanDisplayText(text);
  return displayText.split(/\n{2,}/).map((block, index) => {
    const trimmed = block.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("• ")) {
      const items = trimmed.split("\n").filter(Boolean);
      return (
        <ul key={index}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInlineText(item.replace(/^[-*•]\s*/, ""))}</li>
          ))}
        </ul>
      );
    }
    return <p key={index}>{renderInlineText(trimmed)}</p>;
  });
}

function renderInlineText(text: string) {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`)|\[\$([^\]]+)\]\(([^)]+)\)/g;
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
    } else {
      nodes.push(
        <span className="skill-ref" title={match[3]} key={`skill-${match.index}`}>
          <Box size={14} />
          {startCaseSkillName(match[2])}
        </span>
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function cleanDisplayText(text: string): string {
  return text
    .replace(/\[\$([^\]]+)\]\(([^)]+)\)/g, "[$$$1]($2)")
    .replace(/<image>[\s\S]*?<\/image>/gi, "")
    .replace(/::git-[a-z-]+\{[^}]*\}/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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
  const hasCurrent = projects.some((project) => project.path === cwd);
  return hasCurrent ? projects : [currentProject, ...projects];
}

function projectInfoFromPath(path: string): ProjectInfo {
  const parts = path.split("/").filter(Boolean);
  return {
    path,
    name: parts.at(-1) || path || "codingx"
  };
}

function isNoisyLiveStatus(text: string | undefined): boolean {
  const normalized = (text || "").trim();
  if (!normalized) return true;
  if (normalized === "skills/changed") return true;
  if (normalized.includes("ignoring interface.defaultPrompt")) return true;
  return normalized.startsWith("{") && normalized.endsWith("}");
}

function SettingsView({ onBack }: { onBack: () => void }) {
  const [selectedSection, setSelectedSection] = useState<SettingsSectionKey>("general");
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
    { key: "environment", icon: Laptop, label: "环境" },
    { key: "worktrees", icon: CornerUpRight, label: "工作树" },
    { key: "browser", icon: Bot, label: "浏览器" },
    { key: "archived", icon: Archive, label: "已归档对话" },
    { key: "usage", icon: Gauge, label: "使用情况和计费" }
  ] as const;
  const currentLabel = sidebarItems.find((item) => item.key === selectedSection)?.label ?? "常规";

  return (
    <div className="settings-screen">
      <aside className="settings-sidebar">
        <button className="settings-back" type="button" onClick={onBack}>
          ← 返回应用
        </button>
        {sidebarItems.map(({ icon: Icon, key, label }) => (
          <button key={key} className={selectedSection === key ? "selected" : ""} type="button" onClick={() => setSelectedSection(key)}>
            <Icon size={18} />
            {label}
          </button>
        ))}
      </aside>

      <section className="settings-content">
        {selectedSection === "general" ? <GeneralSettings /> : null}
        {selectedSection === "environment" ? <EnvironmentSettings /> : null}
        {selectedSection !== "general" && selectedSection !== "environment" ? <PlaceholderSettings title={currentLabel} /> : null}
      </section>
    </div>
  );
}

function GeneralSettings() {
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
        <SettingRow title="默认打开目标" description="默认打开文件和文件夹的位置" value="Zed" />
        <SettingRow title="语言" description="应用 UI 语言" value="自动检测" />
        <SettingRow title="在菜单栏中显示" description="关闭主窗口后，仍在 macOS 菜单栏中保留 Codex" enabled />
        <SettingRow title="运行时防止系统休眠" description="在 Codex 运行对话时，让电脑保持唤醒状态" enabled />
      </section>
    </>
  );
}

function EnvironmentSettings() {
  const [settings, setSettings] = useState<AgentSettings>({ env: { claude: [], codex: [] } });
  const [status, setStatus] = useState("正在读取配置...");

  useEffect(() => {
    let active = true;
    if (!window.codingx.getSettings) {
      setStatus("当前 Electron preload 不支持设置接口，请重启应用。");
      return () => {
        active = false;
      };
    }

    window.codingx
      .getSettings()
      .then((nextSettings) => {
        if (!active) return;
        setSettings(nextSettings);
        setStatus("配置保存在 ~/\.codingx/agent-settings.json");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setStatus(error instanceof Error ? error.message : String(error));
      });

    return () => {
      active = false;
    };
  }, []);

  const updateEnv = (provider: ProviderId, index: number, patch: Partial<AgentEnvironmentVariable>) => {
    setSettings((current) => ({
      ...current,
      env: {
        ...current.env,
        [provider]: current.env[provider].map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item))
      }
    }));
  };

  const addEnv = (provider: ProviderId, key = "") => {
    setSettings((current) => ({
      ...current,
      env: {
        ...current.env,
        [provider]: [...current.env[provider], { key, value: "", enabled: true }]
      }
    }));
  };

  const removeEnv = (provider: ProviderId, index: number) => {
    setSettings((current) => ({
      ...current,
      env: {
        ...current.env,
        [provider]: current.env[provider].filter((_, itemIndex) => itemIndex !== index)
      }
    }));
  };

  const save = async () => {
    if (!window.codingx.updateSettings) return;
    setStatus("正在保存...");
    try {
      const saved = await window.codingx.updateSettings(settings);
      setSettings(saved);
      setStatus("已保存。新的对话会使用这些环境变量。");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <h2>环境</h2>
      <section className="settings-group no-card env-intro">
        <h3>Agent 环境变量</h3>
        <p>按来源分别配置启动环境，用于切换不同的 Claude 或 Codex server、网关和 token。</p>
        <div className="env-toolbar">
          <span>{status}</span>
          <button type="button" onClick={save}>
            保存
          </button>
        </div>
      </section>

      <EnvProviderCard
        provider="claude"
        title="Claude"
        description="会注入到 Claude Agent SDK 的 query 环境中。"
        examples={["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]}
        variables={settings.env.claude}
        onAdd={addEnv}
        onRemove={removeEnv}
        onUpdate={updateEnv}
      />
      <EnvProviderCard
        provider="codex"
        title="Codex"
        description="会注入到 Codex app-server 子进程环境中；变更后新对话会重启 app-server。"
        examples={["OPENAI_BASE_URL", "OPENAI_API_KEY"]}
        variables={settings.env.codex}
        onAdd={addEnv}
        onRemove={removeEnv}
        onUpdate={updateEnv}
      />
    </>
  );
}

function EnvProviderCard({
  description,
  examples,
  provider,
  title,
  variables,
  onAdd,
  onRemove,
  onUpdate
}: {
  description: string;
  examples: string[];
  provider: ProviderId;
  title: string;
  variables: AgentEnvironmentVariable[];
  onAdd: (provider: ProviderId, key?: string) => void;
  onRemove: (provider: ProviderId, index: number) => void;
  onUpdate: (provider: ProviderId, index: number, patch: Partial<AgentEnvironmentVariable>) => void;
}) {
  return (
    <section className="settings-group env-card">
      <div className="env-card-header">
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <button type="button" onClick={() => onAdd(provider)}>
          <Plus size={16} />
          添加变量
        </button>
      </div>
      <div className="env-examples">
        {examples.map((example) => (
          <button key={example} type="button" onClick={() => onAdd(provider, example)}>
            {example}
          </button>
        ))}
      </div>
      <div className="env-table">
        {variables.length === 0 ? <p>暂无环境变量</p> : null}
        {variables.map((variable, index) => (
          <div className="env-row" key={`${provider}-${index}`}>
            <button className={`switch ${variable.enabled ? "on" : ""}`} aria-label={`${variable.key || title} enabled`} type="button" onClick={() => onUpdate(provider, index, { enabled: !variable.enabled })}>
              <span />
            </button>
            <input aria-label="变量名" value={variable.key} onChange={(event) => onUpdate(provider, index, { key: event.target.value })} placeholder="KEY" />
            <input
              aria-label="变量值"
              type={isSecretEnvKey(variable.key) ? "password" : "text"}
              value={variable.value}
              onChange={(event) => onUpdate(provider, index, { value: event.target.value })}
              placeholder="value"
              spellCheck={false}
            />
            <button className="env-remove" type="button" onClick={() => onRemove(provider, index)}>
              删除
            </button>
          </div>
        ))}
      </div>
    </section>
  );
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
