import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowUp,
  Bot,
  Box,
  Check,
  ChevronDown,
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
  History,
  Info,
  Laptop,
  Mic,
  MoreHorizontal,
  PanelLeft,
  Play,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Smartphone,
  TerminalSquare
} from "lucide-react";
import type { AgentMessage, ChatChunk, LocalSession, ProjectInfo, ProviderId, SessionItem, SessionTranscript, SessionTurn } from "../shared/agent";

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

export function App() {
  const [provider, setProvider] = useState<ProviderId>("codex");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [cwd, setCwd] = useState("");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState<"low" | "medium" | "high" | "max">("high");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);
  const [conversationMenuOpen, setConversationMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessions, setSessions] = useState<LocalSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [selectedSession, setSelectedSession] = useState<LocalSession | null>(null);
  const [selectedTranscript, setSelectedTranscript] = useState<SessionTranscript | null>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [detailPanelOpen, setDetailPanelOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const transcriptRef = useRef<HTMLDivElement>(null);

  const activeProvider = providerCopy[provider];
  const compactCwd = cwd.split("/").filter(Boolean).at(-1) || "codingx";
  const projectOptions = useMemo(() => ensureCurrentProject(projects, cwd), [cwd, projects]);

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
    let active = true;
    const session = selectedSession;

    if (!session) {
      setSelectedTranscript(null);
      setTranscriptLoading(false);
      return () => {
        active = false;
      };
    }

    const loadSessionTranscript = window.codingx?.loadSessionTranscript;
    if (!loadSessionTranscript) {
      setSelectedTranscript(null);
      setTranscriptLoading(false);
      return () => {
        active = false;
      };
    }

    setTranscriptLoading(true);
    void loadSessionTranscript(session.id, session.provider)
      .then((transcript) => {
        if (active) setSelectedTranscript(transcript);
      })
      .catch(() => {
        if (active) setSelectedTranscript(null);
      })
      .finally(() => {
        if (active) setTranscriptLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedSession]);

  function openSettings() {
    setSidebarMenuOpen(false);
    setConversationMenuOpen(false);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
    setSettingsOpen(true);
  }

  function selectSession(session: LocalSession) {
    setSelectedSession(session);
    setProvider(session.provider);
    if (session.cwd) setCwd(session.cwd);
    setDetailPanelOpen(false);
    setSidebarMenuOpen(false);
    setConversationMenuOpen(false);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
  }

  function startNewChat() {
    setSelectedSession(null);
    setMessages([]);
    setPrompt("");
    setSidebarMenuOpen(false);
    setConversationMenuOpen(false);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
  }

  function selectProject(project: ProjectInfo) {
    setCwd(project.path);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
  }

  async function addProjectDirectory() {
    const result = await window.codingx?.addProjectDirectory?.();
    if (!result) return;

    setProjects(result.projects);
    if (result.selectedPath) {
      setCwd(result.selectedPath);
      setProjectMenuOpen(false);
      setModeMenuOpen(false);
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
    if (chunk.kind === "status" && !chunk.text) return;

    setMessages((current) => {
      const role = chunk.kind === "assistant" ? "assistant" : chunk.kind === "tool" ? "tool" : "system";
      const last = current[current.length - 1];

      if (chunk.kind === "assistant" && last?.role === "assistant" && last.status === "streaming" && last.provider === chunk.provider) {
        return current.map((message, index) =>
          index === current.length - 1 ? { ...message, content: `${message.content}${chunk.text ?? ""}` } : message
        );
      }

      if (chunk.kind === "done") {
        return current.map((message) => (message.status === "streaming" ? { ...message, status: "complete" } : message));
      }

      if (!chunk.text) return current;

      return [
        ...current,
        {
          id: `${chunk.sessionId}-${Date.now()}-${current.length}`,
          provider: chunk.provider,
          role,
          content: chunk.text,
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

    setPrompt("");
    setIsRunning(true);
    setProjectMenuOpen(false);
    setModeMenuOpen(false);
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

      await window.codingx.chat({ provider, prompt: text, cwd, model: model.trim() || undefined, effort });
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
      setIsRunning(false);
    }
  }

  return (
    <main className="codex-shell">
      <Sidebar
        activeSessionId={selectedSession?.id ?? null}
        conversationMenuOpen={conversationMenuOpen}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        sidebarMenuOpen={sidebarMenuOpen}
        onConversationMenuOpen={() => {
          setConversationMenuOpen(!conversationMenuOpen);
          setSidebarMenuOpen(false);
          setProjectMenuOpen(false);
          setModeMenuOpen(false);
        }}
        onConversationSelect={selectSession}
        onNewChat={startNewChat}
        onOpenSettings={openSettings}
        onSidebarMenuOpen={() => {
          setSidebarMenuOpen(!sidebarMenuOpen);
          setConversationMenuOpen(false);
          setProjectMenuOpen(false);
          setModeMenuOpen(false);
        }}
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
                effort={effort}
                isRunning={isRunning}
                modeMenuOpen={modeMenuOpen}
                model={model}
                onAddProjectDirectory={addProjectDirectory}
                onSelectProject={selectProject}
                projectName={compactCwd}
                projectPath={cwd}
                projectMenuOpen={projectMenuOpen}
                projects={projectOptions}
                prompt={prompt}
                provider={provider}
                setEffort={setEffort}
                setModeMenuOpen={(open) => {
                  setModeMenuOpen(open);
                  setProjectMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setConversationMenuOpen(false);
                }}
                setModel={setModel}
                setProjectMenuOpen={(open) => {
                  setProjectMenuOpen(open);
                  setModeMenuOpen(false);
                  setSidebarMenuOpen(false);
                  setConversationMenuOpen(false);
                }}
                setPrompt={setPrompt}
                submit={submit}
                title={sessionTitle(selectedSession)}
                detailPanelOpen={detailPanelOpen}
                transcript={selectedTranscript}
                transcriptLoading={transcriptLoading}
              />
            ) : messages.length === 0 ? (
              <div className="empty-center">
                <h1>要在 {compactCwd} 中构建什么?</h1>
                <Composer
                  activeProvider={activeProvider}
                  effort={effort}
                  isRunning={isRunning}
                  modeMenuOpen={modeMenuOpen}
                  model={model}
                  onAddProjectDirectory={addProjectDirectory}
                  onSelectProject={selectProject}
                  projectName={compactCwd}
                  projectPath={cwd}
                  projectMenuOpen={projectMenuOpen}
                  projects={projectOptions}
                  prompt={prompt}
                  provider={provider}
                  setEffort={setEffort}
                  setModeMenuOpen={(open) => {
                    setModeMenuOpen(open);
                    setProjectMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setConversationMenuOpen(false);
                  }}
                  setModel={setModel}
                  setProjectMenuOpen={(open) => {
                    setProjectMenuOpen(open);
                    setModeMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setConversationMenuOpen(false);
                  }}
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
                </div>
                <Composer
                  activeProvider={activeProvider}
                  effort={effort}
                  isRunning={isRunning}
                  modeMenuOpen={modeMenuOpen}
                  model={model}
                  onAddProjectDirectory={addProjectDirectory}
                  onSelectProject={selectProject}
                  projectName={compactCwd}
                  projectPath={cwd}
                  projectMenuOpen={projectMenuOpen}
                  projects={projectOptions}
                  prompt={prompt}
                  provider={provider}
                  setEffort={setEffort}
                  setModeMenuOpen={(open) => {
                    setModeMenuOpen(open);
                    setProjectMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setConversationMenuOpen(false);
                  }}
                  setModel={setModel}
                  setProjectMenuOpen={(open) => {
                    setProjectMenuOpen(open);
                    setModeMenuOpen(false);
                    setSidebarMenuOpen(false);
                    setConversationMenuOpen(false);
                  }}
                  setPrompt={setPrompt}
                  submit={submit}
                />
              </div>
            )}
        </div>
      </section>
    </main>
  );
}

function Sidebar({
  activeSessionId,
  conversationMenuOpen,
  onConversationSelect,
  sessions,
  sessionsLoading,
  sidebarMenuOpen,
  onConversationMenuOpen,
  onOpenSettings,
  onNewChat,
  onSidebarMenuOpen
}: {
  activeSessionId: string | null;
  conversationMenuOpen: boolean;
  onConversationSelect: (session: LocalSession) => void;
  sessions: LocalSession[];
  sessionsLoading: boolean;
  sidebarMenuOpen: boolean;
  onConversationMenuOpen: () => void;
  onNewChat: () => void;
  onOpenSettings: () => void;
  onSidebarMenuOpen: () => void;
}) {
  const [visibleSessionCount, setVisibleSessionCount] = useState(10);
  const visibleSessions = sessions.slice(0, visibleSessionCount);
  const hasHiddenSessions = visibleSessionCount < sessions.length;
  const canCollapseSessions = visibleSessionCount > 10;

  useEffect(() => {
    setVisibleSessionCount(10);
  }, [sessions]);

  return (
    <aside className="codex-sidebar">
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
        {sidebarMenuOpen ? <SidebarSortMenu /> : null}
        <div className="conversation-list">
          {sessionsLoading ? <p className="conversation-empty">加载本地对话...</p> : null}
          {!sessionsLoading && sessions.length === 0 ? <p className="conversation-empty">未找到本地对话</p> : null}
          {visibleSessions.map((item, index) => {
            const isCurrent = index === 0;
            return (
            <button
              key={`${item.provider}-${item.id}`}
              className={`${item.id === activeSessionId ? "selected" : ""} ${isCurrent ? "current" : ""}`}
              title={`${item.provider}: ${item.cwd || item.id}`}
              type="button"
              onClick={() => onConversationSelect(item)}
            >
              <span className="conversation-title">{sessionTitle(item)}</span>
              {isCurrent ? (
                <span className="conversation-dot" aria-hidden="true" />
              ) : (
                <CornerUpRight size={14} />
              )}
              {isCurrent ? null : <span className="conversation-time">{formatRelativeTime(item.updatedAt)}</span>}
            </button>
            );
          })}
        </div>
        {!sessionsLoading && (hasHiddenSessions || canCollapseSessions) ? (
          <div className="conversation-list-controls">
          {!sessionsLoading && hasHiddenSessions ? (
            <button className="conversation-list-toggle" type="button" onClick={() => setVisibleSessionCount((count) => Math.min(count + 10, sessions.length))}>
              展开显示
            </button>
          ) : null}
          {!sessionsLoading && canCollapseSessions ? (
            <button className="conversation-list-toggle" type="button" onClick={() => setVisibleSessionCount(10)}>
              折叠显示
            </button>
          ) : null}
          </div>
        ) : null}
        {conversationMenuOpen ? <ConversationMenu /> : null}
      </section>

      <div className="sidebar-footer">
        <button type="button" onClick={onOpenSettings}>
          <Settings size={18} />
          设置
        </button>
        <Smartphone size={17} />
      </div>
    </aside>
  );
}

function SidebarSortMenu() {
  return (
    <div className="sidebar-popover sort-menu">
      <button type="button">
        <Archive size={16} />
        归档所有聊天
      </button>
      <button className="hovered" type="button">
        <Folder size={16} />
        整理侧边栏
        <ChevronDown size={15} />
      </button>
      <button type="button">
        <Clock3 size={16} />
        排序条件
        <ChevronDown size={15} />
      </button>
      <div className="sidebar-submenu">
        <button type="button">
          <Folder size={16} />
          按项目
        </button>
        <button type="button">
          <Folder size={16} />
          近期项目
        </button>
        <button type="button">
          <Clock3 size={16} />
          按时间顺序
          <Check size={16} />
        </button>
      </div>
    </div>
  );
}

function ConversationMenu() {
  return (
    <div className="sidebar-popover conversation-menu-popover">
      <button type="button">
        <Archive size={16} />
        置顶对话
        <small>⌥⌘P</small>
      </button>
      <button type="button">
        <Edit3 size={16} />
        重命名对话
        <small>⌥⌘R</small>
      </button>
      <button type="button">
        <Archive size={16} />
        归档对话
        <small>⇧⌘A</small>
      </button>
      <div className="menu-divider" />
      <button type="button">
        <Folder size={16} />
        复制工作目录
        <small>⇧⌘C</small>
      </button>
      <button type="button">
        <Command size={16} />
        复制会话 ID
        <small>⌥⌘C</small>
      </button>
      <button type="button">
        <Archive size={16} />
        复制深度链接
        <small>⌥⌘L</small>
      </button>
      <button type="button">
        <Archive size={16} />
        复制为 Markdown
      </button>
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
  effort,
  isRunning,
  modeMenuOpen,
  model,
  onAddProjectDirectory,
  onSelectProject,
  projectName,
  projectPath,
  projectMenuOpen,
  projects,
  prompt,
  provider,
  setEffort,
  setModeMenuOpen,
  setModel,
  setProjectMenuOpen,
  setPrompt,
  submit,
  compact = false
}: {
  activeProvider: { name: string; subtitle: string; model: string };
  effort: "low" | "medium" | "high" | "max";
  isRunning: boolean;
  modeMenuOpen: boolean;
  model: string;
  onAddProjectDirectory: () => void;
  onSelectProject: (project: ProjectInfo) => void;
  projectName: string;
  projectPath: string;
  projectMenuOpen: boolean;
  projects: ProjectInfo[];
  prompt: string;
  provider: ProviderId;
  setEffort: (effort: "low" | "medium" | "high" | "max") => void;
  setModeMenuOpen: (open: boolean) => void;
  setModel: (model: string) => void;
  setProjectMenuOpen: (open: boolean) => void;
  setPrompt: (prompt: string) => void;
  submit: (event?: FormEvent) => void;
  compact?: boolean;
}) {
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
          <button className="permission-chip" type="button">
            <ShieldAlert size={15} />
            完全访问权限
            <ChevronDown size={14} />
          </button>
        </div>

        <div className="composer-right-controls">
          <input
            aria-label="Model override"
            aria-hidden="true"
            className="hidden-model-input"
            tabIndex={-1}
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder={activeProvider.name}
          />
          <button className="model-text" title={activeProvider.subtitle} type="button">
            <span>▸</span>
            {provider === "codex" ? activeProvider.model : "Claude"}
          </button>
          <button className="effort-chip" type="button" onClick={() => setEffort(effort === "high" ? "medium" : "high")}>
            {effort === "high" ? "高" : "中"}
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
            <button className="context-pill" type="button" onClick={() => setModeMenuOpen(!modeMenuOpen)}>
              <Laptop size={16} />
              本地模式
              <ChevronDown size={13} />
            </button>
            <button className="context-pill" type="button">
              <GitBranch size={16} />
              master
              <ChevronDown size={13} />
            </button>
          </div>

          {projectMenuOpen ? <ProjectMenu projects={projects} selectedProjectPath={projectPath} onAddProjectDirectory={onAddProjectDirectory} onSelectProject={onSelectProject} /> : null}
          {modeMenuOpen ? <ModeMenu /> : null}
        </>
      ) : null}
    </form>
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

function ModeMenu() {
  return (
    <div className="floating-menu mode-menu">
      <p>启动模式</p>
      <button type="button">
        <Laptop size={16} />
        在本地处理
        <Check size={16} />
      </button>
      <button type="button">
        <CornerUpRight size={16} />
        新工作树
      </button>
      <button type="button">
        <Bot size={16} />
        云端
      </button>
      <div className="menu-divider" />
      <button type="button">
        <Gauge size={16} />
        剩余额度
        <ChevronDown size={15} />
      </button>
    </div>
  );
}

function ChatDetailView({
  activeProvider,
  effort,
  isRunning,
  modeMenuOpen,
  model,
  onAddProjectDirectory,
  onSelectProject,
  projectName,
  projectPath,
  projectMenuOpen,
  projects,
  prompt,
  provider,
  setEffort,
  setModeMenuOpen,
  setModel,
  setProjectMenuOpen,
  setPrompt,
  submit,
  title,
  detailPanelOpen,
  transcript,
  transcriptLoading
}: {
  activeProvider: { name: string; subtitle: string; model: string };
  effort: "low" | "medium" | "high" | "max";
  isRunning: boolean;
  modeMenuOpen: boolean;
  model: string;
  onAddProjectDirectory: () => void;
  onSelectProject: (project: ProjectInfo) => void;
  projectName: string;
  projectPath: string;
  projectMenuOpen: boolean;
  projects: ProjectInfo[];
  prompt: string;
  provider: ProviderId;
  setEffort: (effort: "low" | "medium" | "high" | "max") => void;
  setModeMenuOpen: (open: boolean) => void;
  setModel: (model: string) => void;
  setProjectMenuOpen: (open: boolean) => void;
  setPrompt: (prompt: string) => void;
  submit: (event?: FormEvent) => void;
  title: string;
  detailPanelOpen: boolean;
  transcript: SessionTranscript | null;
  transcriptLoading: boolean;
}) {
  const displayTitle = cleanSessionTitle(transcript?.title || title);
  const turns = transcript?.turns ?? [];
  const detailBodyRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (transcriptLoading || !transcript || turns.length === 0) return;

    const scrollToBottom = () => {
      const body = detailBodyRef.current;
      if (!body) return;
      body.scrollTo({ top: body.scrollHeight, behavior: "auto" });
    };

    const firstFrame = requestAnimationFrame(() => {
      scrollToBottom();
      requestAnimationFrame(scrollToBottom);
    });

    return () => cancelAnimationFrame(firstFrame);
  }, [transcript?.id, transcriptLoading, turns.length]);

  return (
    <div className={`chat-detail-shell ${detailPanelOpen ? "with-side-panel" : "side-panel-closed"}`}>
      <header className="chat-detail-header">
        <h2>{displayTitle}</h2>
        <button aria-label="Conversation options" className="chat-header-more" type="button">
          <MoreHorizontal size={17} />
        </button>
      </header>

      <section className="chat-detail-body" ref={detailBodyRef}>
        {transcriptLoading ? <p className="detail-empty-state">正在读取本地 session...</p> : null}
        {!transcriptLoading && turns.length === 0 ? <p className="detail-empty-state">这个 session 暂时没有可渲染的消息。</p> : null}
        {turns.map((turn) => (
          <SessionTurnView key={turn.id} turn={turn} />
        ))}
      </section>

      {detailPanelOpen ? <SessionSidePanel transcript={transcript} /> : null}

      <div className="detail-composer-wrap">
        <Composer
          activeProvider={activeProvider}
          effort={effort}
          isRunning={isRunning}
          modeMenuOpen={modeMenuOpen}
          model={model}
          onAddProjectDirectory={onAddProjectDirectory}
          onSelectProject={onSelectProject}
          projectName={projectName}
          projectPath={projectPath}
          projectMenuOpen={projectMenuOpen}
          projects={projects}
          prompt={prompt}
          provider={provider}
          setEffort={setEffort}
          setModeMenuOpen={setModeMenuOpen}
          setModel={setModel}
          setProjectMenuOpen={setProjectMenuOpen}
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
      <div className="message-meta">{isUser ? "你" : providerCopy[message.provider].name}</div>
      <p>{message.content}</p>
      {message.status === "streaming" ? <span className="streaming-dot">处理中</span> : null}
    </article>
  );
}

function SessionTurnView({ turn }: { turn: SessionTurn }) {
  const toolItems = turn.items.filter((item) => item.kind !== "assistant");
  const finalAnswer = turn.finalAnswer || turn.items.find((item) => item.kind === "assistant")?.text || "";
  const completed = turn.status === "completed" && Boolean(finalAnswer);
  const duration = formatDuration(turn.startedAt, turn.completedAt);
  const userText = cleanDisplayText(turn.userText);
  const answerTime = formatClockTime(turn.completedAt || turn.startedAt);

  return (
    <article className="session-turn">
      <div className="user-query-row">
        <div className="user-query-bubble">{renderInlineText(userText)}</div>
      </div>

      {toolItems.length > 0 ? (
        <details className="turn-tools" open={!completed}>
          <summary>
            <span>{completed ? `已处理 ${duration}` : "处理中"}</span>
            <ChevronDown size={15} />
          </summary>
          <div className="tool-stack">
            {toolItems.map((item) => (
              <ToolCallCard key={item.id} item={item} />
            ))}
          </div>
        </details>
      ) : (
        <div className="turn-divider"><span>{completed ? `已处理 ${duration}` : "处理中"}</span></div>
      )}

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
}

function ToolCallCard({ item }: { item: SessionItem }) {
  const hasBody = Boolean(item.text || item.input || item.output);

  return (
    <details className={`tool-call-card ${item.status === "failed" ? "failed" : ""}`} open={item.status === "failed"}>
      <summary>
        <span className="tool-card-icon">{toolGlyph(item.kind)}</span>
        <span className="tool-card-title">{item.title}</span>
        <span className={`tool-status ${item.status || "completed"}`}>{statusCopy(item.status)}</span>
        <ChevronDown size={15} />
      </summary>
      {hasBody ? (
        <div className="tool-card-body">
          {item.text ? <p>{item.text}</p> : null}
          {item.input ? <pre>{item.input}</pre> : null}
          {item.output ? <pre>{item.output}</pre> : null}
        </div>
      ) : null}
    </details>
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

function sessionTitle(session: LocalSession): string {
  const fallback = session.cwd.split("/").filter(Boolean).at(-1) || `${session.provider} session`;
  const title = cleanSessionTitle(session.name?.trim() || session.preview || fallback);
  return title || fallback;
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

function toolGlyph(kind: SessionItem["kind"]): string {
  if (kind === "command") return "›_";
  if (kind === "file_change") return "+";
  if (kind === "reasoning") return "··";
  if (kind === "subagent") return "◇";
  return "⌘";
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

function SettingsView({ onBack }: { onBack: () => void }) {
  const sidebarItems = [
    [Settings, "常规"],
    [Circle, "外观"],
    [Clock3, "配置"],
    [Gauge, "个性化"],
    [Command, "键盘快捷键"],
    [Box, "MCP 服务器"],
    [History, "钩子"],
    [Search, "连接"],
    [GitBranch, "Git"],
    [Laptop, "环境"],
    [CornerUpRight, "工作树"],
    [Bot, "浏览器"],
    [Archive, "已归档对话"],
    [Gauge, "使用情况和计费"]
  ] as const;

  return (
    <div className="settings-screen">
      <aside className="settings-sidebar">
        <button className="settings-back" type="button" onClick={onBack}>
          ← 返回应用
        </button>
        {sidebarItems.map(([Icon, label], index) => (
          <button key={label} className={index === 0 ? "selected" : ""} type="button">
            <Icon size={18} />
            {label}
          </button>
        ))}
      </aside>

      <section className="settings-content">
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
          <SettingRow title="自动审核" description="Codex 可以读取和编辑其工作区中的文件。Codex 会自动审核额外访问权限请求。" enabled />
          <SettingRow title="完全访问权限" description="当 Codex 以完全访问权限运行时，无需你批准，即可编辑你的电脑上的任何文件并运行联网命令。" enabled />
        </section>

        <section className="settings-group">
          <h3>常规</h3>
          <SettingRow title="默认打开目标" description="默认打开文件和文件夹的位置" value="Zed" />
          <SettingRow title="语言" description="应用 UI 语言" value="自动检测" />
          <SettingRow title="在菜单栏中显示" description="关闭主窗口后，仍在 macOS 菜单栏中保留 Codex" enabled />
          <SettingRow title="运行时防止系统休眠" description="在 Codex 运行对话时，让电脑保持唤醒状态" enabled />
        </section>
      </section>
    </div>
  );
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
