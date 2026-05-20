import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentEnvironmentVariable, AgentLaunchProfile, AgentSettings, AgentShortcutSettings, ProviderId } from "../shared/agent.js";

const configDir = join(homedir(), "\.codingx");
const settingsFile = join(configDir, "agent-settings.json");

const defaultSettings: AgentSettings = {
  launchProfiles: {
    claude: [],
    codex: []
  },
  shortcuts: {}
};

type LegacyAgentSettings = Partial<AgentSettings> & {
  env?: Partial<Record<ProviderId, unknown>>;
};

const envNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function readAgentSettings(): Promise<AgentSettings> {
  try {
    const raw = await readFile(settingsFile, "utf-8");
    return normalizeSettings(JSON.parse(raw) as LegacyAgentSettings);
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

export function providerLaunchProfileFromSettings(settings: AgentSettings, provider: ProviderId, profileId?: string): AgentLaunchProfile | undefined {
  if (!profileId) return undefined;
  const profiles = settings.launchProfiles?.[provider] || [];
  return profiles.find((profile) => profile.enabled && profile.id === profileId);
}

export function providerEnvFromSettings(settings: AgentSettings, provider: ProviderId, profileId?: string): Record<string, string> {
  const env: Record<string, string> = {};
  const profile = providerLaunchProfileFromSettings(settings, provider, profileId);
  for (const item of profile?.env || []) {
    mergeEnvItem(env, item);
  }
  return env;
}

function mergeEnvItem(env: Record<string, string>, item: AgentEnvironmentVariable): void {
  const key = item.key.trim();
  if (!item.enabled || !envNamePattern.test(key)) return;
  env[key] = item.value;
}

function normalizeSettings(settings: LegacyAgentSettings): AgentSettings {
  return {
    launchProfiles: {
      claude: normalizeLaunchProfilesWithLegacyEnv(settings, "claude"),
      codex: normalizeLaunchProfilesWithLegacyEnv(settings, "codex")
    },
    shortcuts: normalizeShortcutSettings(settings.shortcuts)
  };
}

function normalizeLaunchProfilesWithLegacyEnv(settings: LegacyAgentSettings, provider: ProviderId): AgentLaunchProfile[] {
  const profiles = normalizeLaunchProfiles(settings.launchProfiles?.[provider], provider);
  if (profiles.length > 0) return profiles;

  const legacyEnv = normalizeEnvList(settings.env?.[provider]);
  if (legacyEnv.length === 0) return [];

  return [legacyEnvProfile(provider, legacyEnv)];
}

function legacyEnvProfile(provider: ProviderId, env: AgentEnvironmentVariable[]): AgentLaunchProfile {
  return {
    id: `${provider}-default`,
    provider,
    name: `${provider === "claude" ? "Claude" : "Codex"} Default`,
    enabled: true,
    command: provider === "claude" ? "claude" : undefined,
    args: provider === "claude" ? "--teammate-mode in-process --dangerously-skip-permissions" : undefined,
    env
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

function normalizeLaunchProfiles(items: unknown, provider: ProviderId): AgentLaunchProfile[] {
  if (!Array.isArray(items)) return [];

  return items
    .filter((item): item is Partial<AgentLaunchProfile> => Boolean(item) && typeof item === "object")
    .map((item, index) => {
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `${provider}-${index + 1}`;
      const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : `${provider === "claude" ? "Claude" : "Codex"} ${index + 1}`;
      const effort = ["low", "medium", "high", "max"].includes(String(item.effort)) ? item.effort : undefined;

      return {
        id,
        provider,
        name,
        enabled: item.enabled !== false,
        command: typeof item.command === "string" ? item.command.trim() : undefined,
        args: typeof item.args === "string" ? item.args.trim() : undefined,
        model: typeof item.model === "string" ? item.model.trim() : undefined,
        effort,
        env: normalizeEnvList(item.env)
      };
    })
    .filter((item) => item.name.length > 0);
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
