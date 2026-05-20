import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { AgentPermissionMode, ChatRequest, ChatResult } from "../../shared/agent.js";
import { promptWithAttachmentContext, supportedImageMediaType } from "./attachments.js";
import type { AgentAdapter, ChunkEmitter, JsonRpcMessage } from "./types.js";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

type CodexApprovalPolicy = "never" | "on-request" | "on-failure" | "untrusted";
type CodexThreadSandbox = "read-only" | "workspace-write" | "danger-full-access";
type CodexSandboxPolicy =
  | { type: "readOnly" }
  | {
      type: "workspaceWrite";
      writableRoots: string[];
      networkAccess: boolean;
      excludeTmpdirEnvVar: boolean;
      excludeSlashTmp: boolean;
    }
  | { type: "dangerFullAccess" };
type CodexTurnInput = Array<
  | { type: "text"; text: string; text_elements: [] }
  | { type: "local_image"; path: string }
>;

function codexPermissionParams(permissionMode: AgentPermissionMode | undefined, cwd: string, writableRoots: string[] = []) {
  const workspaceWrite: CodexSandboxPolicy = {
    type: "workspaceWrite",
    writableRoots: uniquePaths([cwd, ...writableRoots]),
    networkAccess: true,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false
  };

  if (permissionMode === "full") {
    return {
      approvalPolicy: "never" as CodexApprovalPolicy,
      threadSandbox: "danger-full-access" as CodexThreadSandbox,
      sandboxPolicy: { type: "dangerFullAccess" } as CodexSandboxPolicy
    };
  }

  if (permissionMode === "auto") {
    return {
      approvalPolicy: "on-failure" as CodexApprovalPolicy,
      threadSandbox: "workspace-write" as CodexThreadSandbox,
      sandboxPolicy: workspaceWrite
    };
  }

  return {
    approvalPolicy: "on-request" as CodexApprovalPolicy,
    threadSandbox: "workspace-write" as CodexThreadSandbox,
    sandboxPolicy: workspaceWrite
  };
}

function parseShellArgs(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (const char of value) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        args.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }

  if (escaping) current += "\\";
  if (current) args.push(current);
  return args;
}

class CodexAppServerClient {
  private process?: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private initialized = false;
  private streamEmitter?: ChunkEmitter;
  private activeSessionId?: string;
  private envSignature = "";

  async ensureStarted(emit: ChunkEmitter, sessionId: string, request: ChatRequest, envOverrides: Record<string, string> = {}): Promise<void> {
    this.streamEmitter = emit;
    this.activeSessionId = sessionId;
    const launchProfile = request.launchProfile;
    const command = launchProfile?.command?.trim() || join(process.cwd(), "node_modules", ".bin", "codex");
    const args = [...parseShellArgs(launchProfile?.args), "app-server", "--listen", "stdio://"];
    const nextEnvSignature = stableEnvSignature(envOverrides, command, args);

    if (this.process && this.envSignature !== nextEnvSignature) {
      this.process.kill();
      this.process = undefined;
      this.initialized = false;
    }

    if (!this.process) {
      const child = spawn(command, args, {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...envOverrides,
          PATH: `${join(process.cwd(), "node_modules", ".bin")}:${process.env.PATH ?? ""}`
        }
      });
      this.process = child;
      this.envSignature = nextEnvSignature;

      const stdout = createInterface({ input: child.stdout });
      stdout.on("line", (line) => this.handleLine(line));
      child.stderr.on("data", (data: Buffer) => {
        this.emitStatus(String(data));
      });
      child.on("exit", (code) => {
        if (this.process !== child) return;
        this.initialized = false;
        this.process = undefined;
        this.emitStatus(`Codex app-server exited with code ${code ?? "unknown"}`);
      });
      child.on("error", (error) => {
        if (this.process !== child) return;
        this.rejectAll(error);
        this.emitError(error.message);
      });
    }

    if (!this.initialized) {
      await this.request("initialize", {
        clientInfo: {
          name: "codingx",
          title: "CodingX",
          version: "0.1.0"
        }
      });
      this.notify("initialized", {});
      this.initialized = true;
    }
  }

  async startThread(request: ChatRequest): Promise<string> {
    const cwd = request.cwd || process.cwd();
    const permissions = codexPermissionParams(request.permissionMode, cwd, attachmentRootDirs(request));
    const model = request.launchProfile?.model?.trim() || request.model || undefined;
    const response = await this.request("thread/start", {
      model,
      cwd,
      approvalPolicy: permissions.approvalPolicy,
      sandbox: permissions.threadSandbox,
      personality: "pragmatic",
      serviceName: "codingx"
    });
    const thread = (response as { thread?: { id?: string } }).thread;
    if (!thread?.id) throw new Error("Codex app-server did not return a thread id");
    return thread.id;
  }

  async startTurn(threadId: string, request: ChatRequest): Promise<void> {
    const cwd = request.cwd || process.cwd();
    const permissions = codexPermissionParams(request.permissionMode, cwd, attachmentRootDirs(request));
    const model = request.launchProfile?.model?.trim() || request.model || undefined;
    const effort = request.launchProfile?.effort || request.effort || "medium";
    await this.request("turn/start", {
      threadId,
      input: codexTurnInput(request),
      cwd,
      approvalPolicy: permissions.approvalPolicy,
      sandboxPolicy: permissions.sandboxPolicy,
      model,
      effort: effort === "max" ? "high" : effort,
      personality: "pragmatic"
    });
  }

  setEmitter(emit: ChunkEmitter, sessionId: string): void {
    this.streamEmitter = emit;
    this.activeSessionId = sessionId;
  }

  private request(method: string, params?: unknown): Promise<unknown> {
    if (!this.process) return Promise.reject(new Error("Codex app-server process is not running"));

    const id = this.nextId++;
    const payload = JSON.stringify({ method, id, params });

    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process?.stdin.write(`${payload}\n`, (error) => {
        if (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  private notify(method: string, params?: unknown): void {
    this.process?.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;

    let message: JsonRpcMessage;
    try {
      message = JSON.parse(line) as JsonRpcMessage;
    } catch {
      this.emitStatus(line);
      return;
    }

    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        pending?.reject(new Error(message.error.message || `Codex request ${message.id} failed`));
      } else {
        pending?.resolve(message.result);
      }
      return;
    }

    this.handleNotification(message);
  }

  private handleNotification(message: JsonRpcMessage): void {
    const sessionId = this.activeSessionId || randomUUID();
    const method = message.method || "notification";
    const params = message.params as Record<string, unknown> | undefined;

    if (method === "item/agentMessage/delta") {
      const delta = params?.delta;
      const text = typeof delta === "string" ? delta : "";
      if (text) this.streamEmitter?.({ sessionId, provider: "codex", kind: "assistant", text, raw: message });
      return;
    }

    if (method === "item/completed") {
      const item = params?.item as Record<string, unknown> | undefined;
      if (item?.type === "agentMessage") return;

      const text = extractCodexItemText(item);
      if (text) {
        this.streamEmitter?.({ sessionId, provider: "codex", kind: "tool", text, raw: message });
      }
      return;
    }

    if (method === "turn/completed") {
      this.streamEmitter?.({ sessionId, provider: "codex", kind: "done", raw: message });
      return;
    }

    if (method === "error") {
      const error = (params?.error as { message?: string } | undefined)?.message || "Codex app-server error";
      this.emitError(error);
      return;
    }

    if (method.includes("requestApproval")) {
      this.streamEmitter?.({ sessionId, provider: "codex", kind: "tool", text: "Codex is waiting for an approval in the app-server protocol.", raw: message });
      return;
    }

    this.streamEmitter?.({ sessionId, provider: "codex", kind: "status", text: method, raw: message });
  }

  private emitStatus(text: string): void {
    this.streamEmitter?.({ sessionId: this.activeSessionId || randomUUID(), provider: "codex", kind: "status", text });
  }

  private emitError(text: string): void {
    this.streamEmitter?.({ sessionId: this.activeSessionId || randomUUID(), provider: "codex", kind: "error", text });
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

function extractCodexItemText(item?: Record<string, unknown>): string {
  if (!item) return "";
  if (typeof item.text === "string") return item.text;
  if (typeof item.message === "string") return item.message;
  if (typeof item.command === "string") return item.command;

  const content = item.content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== "object") return "";
        const value = part as Record<string, unknown>;
        return typeof value.text === "string" ? value.text : "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return "";
}

const codexClient = new CodexAppServerClient();

export class CodexAgentAdapter implements AgentAdapter {
  async run(request: ChatRequest, emit: ChunkEmitter): Promise<ChatResult> {
    let sessionId = request.sessionId ?? randomUUID();
    let text = "";

    const collectingEmitter: ChunkEmitter = (chunk) => {
      if (chunk.kind === "assistant" && chunk.text) text += chunk.text;
      emit(chunk);
    };

    try {
      emit({ sessionId, provider: "codex", kind: "status", text: `Starting Codex app-server${request.launchProfile ? ` (${request.launchProfile.name})` : ""}` });
      await codexClient.ensureStarted(collectingEmitter, sessionId, request, request.env);
      const threadId = await codexClient.startThread(request);
      if (!request.sessionId) {
        sessionId = threadId;
        codexClient.setEmitter(collectingEmitter, sessionId);
      }
      emit({ sessionId, provider: "codex", kind: "status", text: `Codex thread ${threadId}` });
      return await new Promise<ChatResult>((resolve) => {
        const timeout = setTimeout(() => {
          resolve({ sessionId, provider: "codex", text: text.trim() });
        }, 10 * 60 * 1000);

        const finish: ChunkEmitter = (chunk) => {
          collectingEmitter(chunk);
          if (chunk.kind === "done") {
            clearTimeout(timeout);
            resolve({ sessionId, provider: "codex", text: text.trim() });
          }
        };

        codexClient.setEmitter(finish, sessionId);
        void codexClient.startTurn(threadId, request).catch((error: unknown) => {
          clearTimeout(timeout);
          const message = error instanceof Error ? error.message : String(error);
          emit({ sessionId, provider: "codex", kind: "error", text: message });
          resolve({ sessionId, provider: "codex", text: text.trim() });
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emit({ sessionId, provider: "codex", kind: "error", text: message });
      throw error;
    }
  }
}

function attachmentRootDirs(request: ChatRequest): string[] {
  return uniquePaths((request.attachments ?? []).map((attachment) => dirname(attachment.path)));
}

function uniquePaths(paths: string[]): string[] {
  return Array.from(new Set(paths.filter(Boolean)));
}

function codexTurnInput(request: ChatRequest): CodexTurnInput {
  const attachments = request.attachments ?? [];
  const input: CodexTurnInput = [{ type: "text", text: promptWithAttachmentContext(request.prompt, attachments), text_elements: [] }];

  for (const attachment of attachments) {
    if (supportedImageMediaType(attachment)) {
      input.push({ type: "local_image", path: attachment.path });
    }
  }

  return input;
}

function stableEnvSignature(env: Record<string, string> = {}, command = "", args: string[] = []): string {
  return [
    `command=${command}`,
    `args=${args.join("\u0000")}`,
    ...Object.keys(env)
    .sort()
    .map((key) => `${key}=${env[key]}`)
  ].join("\n");
}
