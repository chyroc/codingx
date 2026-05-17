import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Bot, CheckCircle2, ChevronDown, Code2, Command, Folder, Loader2, PanelLeft, Send, Settings2, Sparkles, TerminalSquare } from "lucide-react";
import type { AgentMessage, ChatChunk, ProviderId, RuntimeStatus } from "../shared/agent";

const providerCopy: Record<ProviderId, { name: string; subtitle: string; accent: string }> = {
  claude: {
    name: "Claude Agent",
    subtitle: "Agent SDK streaming",
    accent: "#b65f2a"
  },
  codex: {
    name: "Codex Server",
    subtitle: "App-server protocol",
    accent: "#0a84ff"
  }
};

const starterPrompts = [
  "Inspect this repo and summarize the fastest useful next step.",
  "Find risky files for a first implementation pass.",
  "Create a minimal test plan for the current workspace."
];

export function App() {
  const [provider, setProvider] = useState<ProviderId>("claude");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [cwd, setCwd] = useState("");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState<"low" | "medium" | "high" | "max">("medium");
  const transcriptRef = useRef<HTMLDivElement>(null);

  const activeProvider = providerCopy[provider];

  useEffect(() => {
    void window.codingx.runtimeStatus().then((runtime) => {
      setStatus(runtime);
      setCwd(runtime.cwd);
    });

    return window.codingx.onChatChunk((chunk) => {
      applyChunk(chunk);
    });
  }, []);

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const providerHealth = useMemo(() => {
    if (!status) return "Checking";
    return status[provider] ? "Ready" : "Install pending";
  }, [provider, status]);

  function applyChunk(chunk: ChatChunk) {
    if (chunk.kind === "status" && !chunk.text) return;

    setMessages((current) => {
      const role = chunk.kind === "assistant" ? "assistant" : chunk.kind === "tool" ? "tool" : chunk.kind === "error" ? "system" : "system";
      const last = current[current.length - 1];

      if (chunk.kind === "assistant" && last?.role === "assistant" && last.status === "streaming" && last.provider === chunk.provider) {
        return current.map((message, index) =>
          index === current.length - 1
            ? { ...message, content: `${message.content}${chunk.text ?? ""}`, status: chunk.kind === "done" ? "complete" : "streaming" }
            : message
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
    <main className="app-shell">
      <aside className="sidebar">
        <div className="traffic-space" />
        <div className="brand-row">
          <div className="brand-mark">
            <Command size={18} />
          </div>
          <div>
            <h1>CodingX</h1>
            <p>Local agent console</p>
          </div>
        </div>

        <nav className="nav-stack" aria-label="Providers">
          <button className={`nav-item ${provider === "claude" ? "is-active" : ""}`} onClick={() => setProvider("claude")} type="button">
            <Sparkles size={18} />
            <span>Claude</span>
            <span className="nav-status" />
          </button>
          <button className={`nav-item ${provider === "codex" ? "is-active" : ""}`} onClick={() => setProvider("codex")} type="button">
            <TerminalSquare size={18} />
            <span>Codex</span>
            <span className="nav-status" />
          </button>
        </nav>

        <section className="sidebar-section">
          <p className="section-label">Workspace</p>
          <label className="field compact-field">
            <Folder size={15} />
            <input value={cwd} onChange={(event) => setCwd(event.target.value)} aria-label="Workspace path" />
          </label>
        </section>

        <section className="sidebar-section bottom-section">
          <p className="section-label">Runtime</p>
          <div className="runtime-pill">
            <CheckCircle2 size={15} />
            <span>{providerHealth}</span>
          </div>
        </section>
      </aside>

      <section className="content-area">
        <header className="toolbar">
          <div className="context-title">
            <button className="icon-button" type="button" aria-label="Toggle Sidebar">
              <PanelLeft size={18} />
            </button>
            <div>
              <h2>{activeProvider.name}</h2>
              <p>{activeProvider.subtitle}</p>
            </div>
          </div>

          <div className="toolbar-actions">
            <div className="segmented-control" role="tablist" aria-label="Effort">
              {(["low", "medium", "high", "max"] as const).map((item) => (
                <button key={item} className={effort === item ? "is-selected" : ""} onClick={() => setEffort(item)} type="button">
                  {item}
                </button>
              ))}
            </div>
            <button className="icon-button" type="button" aria-label="Settings">
              <Settings2 size={18} />
            </button>
          </div>
        </header>

        <section className="hero-band" style={{ "--provider-accent": activeProvider.accent } as React.CSSProperties}>
          <div>
            <div className="eyebrow">
              <Bot size={15} />
              <span>{providerHealth}</span>
            </div>
            <h3>Chat with local coding agents.</h3>
            <p>Claude runs through the Agent SDK. Codex runs through the app-server protocol over local stdio.</p>
          </div>
          <label className="model-field">
            <Code2 size={16} />
            <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model override" aria-label="Model override" />
            <ChevronDown size={16} />
          </label>
        </section>

        <div className="transcript" ref={transcriptRef}>
          {messages.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">
                <Sparkles size={24} />
              </div>
              <div className="starter-grid">
                {starterPrompts.map((item) => (
                  <button key={item} type="button" onClick={() => setPrompt(item)}>
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message) => <MessageBubble key={message.id} message={message} />)
          )}
        </div>

        <form className="composer" onSubmit={submit}>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={`Message ${activeProvider.name}`}
            aria-label="Message prompt"
          />
          <button className="send-button" type="submit" disabled={!prompt.trim() || isRunning} aria-label="Send Message">
            {isRunning ? <Loader2 className="spin" size={18} /> : <Send size={18} />}
          </button>
        </form>
      </section>
    </main>
  );
}

function MessageBubble({ message }: { message: AgentMessage }) {
  return (
    <article className={`message ${message.role} ${message.status === "error" ? "is-error" : ""}`}>
      <div className="message-meta">
        <span>{message.role === "user" ? "You" : providerCopy[message.provider].name}</span>
        {message.status === "streaming" ? <span>Streaming</span> : null}
      </div>
      <p>{message.content}</p>
    </article>
  );
}
