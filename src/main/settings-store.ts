import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentEnvironmentVariable, AgentSettings, AgentShortcutSettings, ProviderId } from "../shared/agent.js";

const configDir = join(homedir(), "\.codingx");
const settingsFile = join(configDir, "agent-settings.json");

const defaultSettings: AgentSettings = {
  env: {
    claude: [],
    codex: []
  },
  shortcuts: {}
};

const envNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function readAgentSettings(): Promise<AgentSettings> {
  try {
    const raw = await readFile(settingsFile, "utf-8");
    return normalizeSettings(JSON.parse(raw) as Partial<AgentSettings>);
  } catch {
    await writeAgentSettings(defaultSettings);
    return defaultSettings;
  }
}

export async function writeAgentSettings(settings: AgentSettings): Promise<AgentSettings> {
  const normalized = normalizeSettings(settings);
  await mkdir(configDir, { recursive: true });
  await writeFile(settingsFile, `${JSON.stringify(normalized, null, 2)}\n`, "utf-8");
  return normalized;
}

export function providerEnvFromSettings(settings: AgentSettings, provider: ProviderId): Record<string, string> {
  const env: Record<string, string> = {};
  for (const item of settings.env[provider] || []) {
    const key = item.key.trim();
    if (!item.enabled || !envNamePattern.test(key)) continue;
    env[key] = item.value;
  }
  return env;
}

function normalizeSettings(settings: Partial<AgentSettings>): AgentSettings {
  return {
    env: {
      claude: normalizeEnvList(settings.env?.claude),
      codex: normalizeEnvList(settings.env?.codex)
    },
    shortcuts: normalizeShortcutSettings(settings.shortcuts)
  };
}

function normalizeEnvList(items: unknown): AgentEnvironmentVariable[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item): item is Partial<AgentEnvironmentVariable> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      key: typeof item.key === "string" ? item.key.trim() : "",
      value: typeof item.value === "string" ? item.value : "",
      enabled: item.enabled !== false
    }))
    .filter((item) => item.key.length > 0);
}

function normalizeShortcutSettings(items: unknown): AgentShortcutSettings {
  if (!items || typeof items !== "object" || Array.isArray(items)) return {};

  const shortcuts: AgentShortcutSettings = {};
  for (const [key, value] of Object.entries(items as Record<string, unknown>)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;

    if (Array.isArray(value)) {
      shortcuts[cleanKey] = value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean);
    } else if (typeof value === "string") {
      const binding = value.trim();
      if (binding) shortcuts[cleanKey] = [binding];
    }
  }

  return shortcuts;
}
