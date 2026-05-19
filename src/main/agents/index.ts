import type { ProviderId } from "../../shared/agent.js";
import type { AgentAdapter } from "./types.js";

const adapters: Partial<Record<ProviderId, AgentAdapter>> = {};

export async function getAgentAdapter(provider: ProviderId): Promise<AgentAdapter> {
  if (adapters[provider]) return adapters[provider];

  if (provider === "claude") {
    const { ClaudeAgentAdapter } = await import("./claude.js");
    adapters.claude = new ClaudeAgentAdapter();
    return adapters.claude;
  }

  const { CodexAgentAdapter } = await import("./codex.js");
  adapters.codex = new CodexAgentAdapter();
  return adapters.codex;
}
