import type { ProviderId } from "../../shared/agent.js";
import type { AgentAdapter } from "./types.js";
import { ClaudeAgentAdapter } from "./claude.js";
import { CodexAgentAdapter } from "./codex.js";

const adapters: Record<ProviderId, AgentAdapter> = {
  claude: new ClaudeAgentAdapter(),
  codex: new CodexAgentAdapter()
};

export function getAgentAdapter(provider: ProviderId): AgentAdapter {
  return adapters[provider];
}
