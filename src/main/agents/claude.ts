import { randomUUID } from "node:crypto";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { AgentPermissionMode, ChatRequest, ChatResult } from "../../shared/agent.js";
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

export class ClaudeAgentAdapter implements AgentAdapter {
  async run(request: ChatRequest, emit: ChunkEmitter): Promise<ChatResult> {
    const sessionId = request.sessionId ?? randomUUID();
    let finalText = "";

    emit({ sessionId, provider: "claude", kind: "status", text: "Starting Claude Agent SDK" });

    try {
      for await (const message of query({
        prompt: request.prompt,
        options: {
          cwd: request.cwd || process.cwd(),
          model: request.model || undefined,
          effort: request.effort || "medium",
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
