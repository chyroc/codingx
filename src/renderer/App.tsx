import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Bot, CheckCircle2, ChevronDown, Code2, Command, Folder, Loader2, PanelLeft, Send, Settings2, Sparkles, TerminalSquare } from "lucide-react";
import { Button, Card, Chip, Input, ScrollShadow, Spinner, TextArea } from "@heroui/react";
import { EmptyState, Segment } from "@heroui-pro/react";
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
    <main className="app-shell bg-background text-foreground">
      <aside className="sidebar-panel border-separator bg-background/70">
        <div className="traffic-space" />
        <div className="flex items-center gap-3 px-2 pb-5">
          <div className="grid size-9 place-items-center rounded-2xl bg-foreground text-background shadow-surface">
            <Command size={18} />
          </div>
          <div>
            <h1 className="text-sm font-semibold">CodingX</h1>
            <p className="text-muted text-xs">Local agent console</p>
          </div>
        </div>

        <Segment
          aria-label="Provider"
          className="provider-segment"
          selectedKey={provider}
          onSelectionChange={(key) => setProvider(String(key) as ProviderId)}
        >
          <Segment.Item id="claude">
            <Sparkles size={15} />
            Claude
          </Segment.Item>
          <Segment.Item id="codex">
            <Segment.Separator />
            <TerminalSquare size={15} />
            Codex
          </Segment.Item>
        </Segment>

        <section className="sidebar-section">
          <p className="section-label">Workspace</p>
          <Input
            aria-label="Workspace path"
            className="w-full text-xs"
            placeholder="Workspace path"
            value={cwd}
            variant="secondary"
            onChange={(event) => setCwd(event.target.value)}
          />
          <div className="flex items-center gap-2 px-1 text-xs text-muted">
            <Folder size={14} />
            <span className="truncate">cwd for both agents</span>
          </div>
        </section>

        <section className="sidebar-section mt-auto">
          <p className="section-label">Runtime</p>
          <Chip color={providerHealth === "Ready" ? "success" : "warning"} size="sm" variant="soft">
            <CheckCircle2 size={13} />
            <Chip.Label>{providerHealth}</Chip.Label>
          </Chip>
        </section>
      </aside>

      <section className="grid min-h-screen min-w-0 flex-1 grid-rows-[auto_auto_1fr_auto] gap-5 px-7 py-6">
        <header className="flex items-center justify-between pt-2">
          <div className="flex items-center gap-3">
            <Button aria-label="Toggle Sidebar" isIconOnly variant="ghost">
              <PanelLeft size={18} />
            </Button>
            <div>
              <h2 className="text-2xl font-semibold leading-none">{activeProvider.name}</h2>
              <p className="text-muted mt-1 text-sm">{activeProvider.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Segment
              aria-label="Reasoning effort"
              selectedKey={effort}
              size="sm"
              variant="ghost"
              onSelectionChange={(key) => setEffort(String(key) as typeof effort)}
            >
              {(["low", "medium", "high", "max"] as const).map((item) => (
                <Segment.Item key={item} id={item}>
                  {item}
                </Segment.Item>
              ))}
            </Segment>
            <Button aria-label="Settings" isIconOnly variant="outline">
              <Settings2 size={18} />
            </Button>
          </div>
        </header>

        <Card className="hero-card" style={{ "--provider-accent": activeProvider.accent } as React.CSSProperties}>
          <Card.Header className="flex-row items-start justify-between gap-6">
            <div>
              <Chip color={providerHealth === "Ready" ? "success" : "warning"} size="sm" variant="soft">
                <Bot size={13} />
                <Chip.Label>{providerHealth}</Chip.Label>
              </Chip>
              <Card.Title className="mt-3 text-2xl">Chat with local coding agents.</Card.Title>
              <Card.Description className="mt-2 max-w-2xl text-sm">
                Claude runs through the Agent SDK. Codex runs through the app-server protocol over local stdio.
              </Card.Description>
            </div>
            <label className="flex min-w-[250px] items-center gap-2 rounded-2xl bg-surface-secondary px-3 py-2">
              <Code2 className="text-muted" size={16} />
              <Input
                aria-label="Model override"
                className="w-full"
                placeholder="Model override"
                value={model}
                variant="secondary"
                onChange={(event) => setModel(event.target.value)}
              />
              <ChevronDown className="text-muted" size={16} />
            </label>
          </Card.Header>
        </Card>

        <ScrollShadow ref={transcriptRef} className="min-h-0 overflow-y-auto px-1 py-1" hideScrollBar size={72}>
          {messages.length === 0 ? (
            <div className="flex h-full min-h-[320px] items-center justify-center">
              <EmptyState className="w-full max-w-2xl rounded-2xl border border-dashed border-border bg-surface/60">
                <EmptyState.Header>
                  <EmptyState.Media variant="icon">
                    <Sparkles size={24} />
                  </EmptyState.Media>
                  <EmptyState.Title>Start a Local Agent Thread</EmptyState.Title>
                  <EmptyState.Description className="max-w-md">
                    Pick Claude or Codex, then send a workspace-aware prompt.
                  </EmptyState.Description>
                </EmptyState.Header>
                <EmptyState.Content className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                  {starterPrompts.map((item) => (
                    <Button key={item} className="h-auto justify-start whitespace-normal text-left" variant="outline" onPress={() => setPrompt(item)}>
                      {item}
                    </Button>
                  ))}
                </EmptyState.Content>
              </EmptyState>
            </div>
          ) : (
            <div className="flex flex-col gap-3 pb-2">
              {messages.map((message) => (
                <MessageBubble key={message.id} message={message} />
              ))}
            </div>
          )}
        </ScrollShadow>

        <form className="composer-card border-separator bg-surface" onSubmit={submit}>
          <TextArea
            aria-label="Message prompt"
            className="min-h-12 flex-1"
            placeholder={`Message ${activeProvider.name}`}
            rows={2}
            value={prompt}
            variant="secondary"
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <Button aria-label="Send Message" isDisabled={!prompt.trim() || isRunning} isIconOnly isPending={isRunning} type="submit">
            {isRunning ? <Spinner color="current" size="sm" /> : <Send size={18} />}
          </Button>
        </form>
      </section>
    </main>
  );
}

function MessageBubble({ message }: { message: AgentMessage }) {
  const isUser = message.role === "user";
  const isError = message.status === "error";

  return (
    <Card className={`message-card ${isUser ? "message-card-user" : ""} ${isError ? "message-card-error" : ""}`} variant={isUser ? "tertiary" : "default"}>
      <Card.Header className="flex-row items-center justify-between gap-3 pb-1">
        <Card.Title className="text-xs font-semibold">{isUser ? "You" : providerCopy[message.provider].name}</Card.Title>
        {message.status === "streaming" ? <Chip size="sm">Streaming</Chip> : null}
      </Card.Header>
      <Card.Content>
        <p className="whitespace-pre-wrap text-sm leading-6">{message.content}</p>
      </Card.Content>
    </Card>
  );
}
