import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentPermissionMode, ChatRequest, ChatResult } from "../../shared/agent.js";
import { promptWithAttachmentContext, supportedImageMediaType } from "./attachments.js";
import type { AgentAdapter, ChunkEmitter } from "./types.js";

function claudePermissionOptions(permissionMode: AgentPermissionMode | undefined) {
  if (permissionMode === "full") {
    return {
      permissionMode: "bypassPermissions" as const,
      allowDangerouslySkipPermissions: true
    };
  }

  if (permissionMode === "auto") {
    return {
      permissionMode: "auto" as const
    };
  }

  return {
    permissionMode: "default" as const
  };
}

function extractText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const value = message as Record<string, unknown>;

  if (typeof value.result === "string") return value.result;
  if (typeof value.message === "string") return value.message;

  const content = value.content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (!block || typeof block !== "object") return "";
        const item = block as Record<string, unknown>;
        if (typeof item.text === "string") return item.text;
        if (typeof item.name === "string") return `Tool: ${item.name}`;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return "";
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

function claudeExtraArgs(args: string | undefined): Record<string, string | null> | undefined {
  const parsed = parseShellArgs(args);
  if (parsed.length === 0) return undefined;

  const extraArgs: Record<string, string | null> = {};
  for (let index = 0; index < parsed.length; index += 1) {
    const item = parsed[index];
    if (!item.startsWith("--")) continue;
    const [rawKey, inlineValue] = item.slice(2).split("=", 2);
    if (!rawKey) continue;
    const next = parsed[index + 1];
    if (inlineValue !== undefined) {
      extraArgs[rawKey] = inlineValue;
    } else if (next && !next.startsWith("--")) {
      extraArgs[rawKey] = next;
      index += 1;
    } else {
      extraArgs[rawKey] = null;
    }
  }

  return Object.keys(extraArgs).length > 0 ? extraArgs : undefined;
}

export class ClaudeAgentAdapter implements AgentAdapter {
  async run(request: ChatRequest, emit: ChunkEmitter): Promise<ChatResult> {
    const sessionId = request.sessionId ?? randomUUID();
    let finalText = "";
    const launchProfile = request.launchProfile;
    const profileModel = launchProfile?.model?.trim() || undefined;
    const profileCommand = launchProfile?.command?.trim() || undefined;
    const profileExtraArgs = claudeExtraArgs(launchProfile?.args);

    emit({ sessionId, provider: "claude", kind: "status", text: `Starting Claude Agent SDK${launchProfile ? ` (${launchProfile.name})` : ""}` });

    try {
      for await (const message of query({
        prompt: await claudePrompt(request),
        options: {
          cwd: request.cwd || process.cwd(),
          model: profileModel || request.model || undefined,
          effort: launchProfile?.effort || request.effort || "medium",
          ...(profileCommand ? { pathToClaudeCodeExecutable: profileCommand } : {}),
          ...(profileExtraArgs ? { extraArgs: profileExtraArgs } : {}),
          ...claudePermissionOptions(request.permissionMode),
          allowedTools: ["Read", "Grep", "Glob"],
          env: {
            ...process.env,
            ...(request.env || {}),
            CLAUDE_AGENT_SDK_CLIENT_APP: "codingx"
          },
          systemPrompt: {
            type: "preset",
            preset: "claude_code",
            append: "You are running inside a desktop chat client. Be concise and surface tool actions clearly."
          }
        }
      })) {
        const text = extractText(message);
        if (text) {
          finalText = text;
          emit({ sessionId, provider: "claude", kind: "assistant", text, raw: message });
        } else {
          emit({ sessionId, provider: "claude", kind: "status", raw: message });
        }
      }

      emit({ sessionId, provider: "claude", kind: "done", text: finalText });
      return { sessionId, provider: "claude", text: finalText };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      emit({ sessionId, provider: "claude", kind: "error", text });
      throw error;
    }
  }
}

async function claudePrompt(request: ChatRequest): Promise<string | AsyncIterable<SDKUserMessage>> {
  const attachments = request.attachments ?? [];
  if (attachments.length === 0) return request.prompt;

  const content: Array<Record<string, unknown>> = [{ type: "text", text: promptWithAttachmentContext(request.prompt, attachments) }];
  for (const attachment of attachments) {
    const mediaType = supportedImageMediaType(attachment);
    if (!mediaType) continue;
    const data = await readFile(attachment.path, "base64");
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: mediaType,
        data
      }
    });
  }

  async function* stream(): AsyncIterable<SDKUserMessage> {
    yield {
      type: "user",
      message: {
        role: "user",
        content
      },
      parent_tool_use_id: null
    } as unknown as SDKUserMessage;
  }

  return stream();
}
