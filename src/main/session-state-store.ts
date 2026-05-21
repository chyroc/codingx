import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LocalSession, ProviderId, SessionStatePatch } from "../shared/agent.js";

type StoredSessionState = {
  name?: string;
  pinnedAt?: number;
  archived?: boolean;
  unread?: boolean;
  updatedAt?: number;
};

type SessionStateFile = {
  sessions: Record<string, StoredSessionState>;
};

const stateDir = join(homedir(), "\.codingx");
const stateFile = join(stateDir, "session-state.json");

const runningSessions = new Set<string>();

export function applySessionStates(sessions: LocalSession[]): LocalSession[] {
  const states = readSessionStates();
  return sessions.map((session) => {
    const key = sessionStateKey(session.provider, session.id);
    return applySessionState(session, states[key], runningSessions.has(key));
  });
}

export function updateSessionState(provider: ProviderId, sessionId: string, patch: SessionStatePatch): StoredSessionState {
  const key = sessionStateKey(provider, sessionId);

  if ("running" in patch) {
    if (patch.running === true) {
      runningSessions.add(key);
    } else {
      runningSessions.delete(key);
    }
  }

  const file = readSessionStateFile();
  const existing = file.sessions[key] ?? {};
  const next: StoredSessionState = { ...existing, updatedAt: Date.now() };

  if ("name" in patch) {
    const name = patch.name?.trim() ?? "";
    if (name) {
      next.name = name;
    } else {
      delete next.name;
    }
  }

  if ("pinned" in patch) {
    if (patch.pinned) {
      next.pinnedAt = Date.now();
    } else {
      delete next.pinnedAt;
    }
  }

  if ("archived" in patch) {
    next.archived = patch.archived === true;
  }

  if ("unread" in patch) {
    next.unread = patch.unread === true;
  }

  if (!next.name && !next.pinnedAt && !next.archived && !next.unread) {
    delete file.sessions[key];
  } else {
    file.sessions[key] = next;
  }

  writeSessionStateFile(file);

  if ("name" in patch) {
    syncNameToExternal(provider, sessionId, patch.name?.trim() || "");
  }

  return next;
}

export function clearSessionState(provider: ProviderId, sessionId: string): void {
  const file = readSessionStateFile();
  delete file.sessions[sessionStateKey(provider, sessionId)];
  writeSessionStateFile(file);
}

function applySessionState(session: LocalSession, state: StoredSessionState | undefined, running: boolean): LocalSession {
  if (!state) return running ? { ...session, running: true } : session;
  return {
    ...session,
    name: session.name ?? state.name ?? null,
    pinned: Boolean(state.pinnedAt),
    pinnedAt: state.pinnedAt,
    archived: Boolean(state.archived),
    unread: Boolean(state.unread),
    running
  };
}

function readSessionStates(): Record<string, StoredSessionState> {
  return readSessionStateFile().sessions;
}

function readSessionStateFile(): SessionStateFile {
  try {
    const raw = readFileSync(stateFile, "utf-8");
    const parsed = JSON.parse(raw) as Partial<SessionStateFile>;
    return { sessions: normalizeSessions(parsed.sessions) };
  } catch {
    return { sessions: {} };
  }
}

function writeSessionStateFile(file: SessionStateFile): void {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile, `${JSON.stringify({ sessions: normalizeSessions(file.sessions) }, null, 2)}\n`, "utf-8");
}

function normalizeSessions(sessions: unknown): Record<string, StoredSessionState> {
  if (!sessions || typeof sessions !== "object") return {};
  const normalized: Record<string, StoredSessionState> = {};

  for (const [key, value] of Object.entries(sessions)) {
    if (!value || typeof value !== "object") continue;
    const item = value as StoredSessionState & { running?: unknown };
    const entry: StoredSessionState = {
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(typeof item.pinnedAt === "number" ? { pinnedAt: item.pinnedAt } : {}),
      ...(item.archived === true ? { archived: true } : {}),
      ...(item.unread === true ? { unread: true } : {}),
      ...(typeof item.updatedAt === "number" ? { updatedAt: item.updatedAt } : {})
    };
    if (entry.name || entry.pinnedAt || entry.archived || entry.unread) {
      normalized[key] = entry;
    }
  }

  return normalized;
}

function sessionStateKey(provider: ProviderId, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

function syncNameToExternal(provider: ProviderId, sessionId: string, name: string): void {
  try {
    if (provider === "codex") {
      const indexPath = join(homedir(), ".codex", "session_index.jsonl");
      const entry = JSON.stringify({ id: sessionId, thread_name: name, updated_at: new Date().toISOString() });
      appendFileSync(indexPath, `${entry}\n`, "utf-8");
    } else if (provider === "claude") {
      import("./session-scanner.js").then(({ findLocalSessionFile }) => {
        const sessionFile = findLocalSessionFile(sessionId, provider);
        if (sessionFile) {
          const entry = JSON.stringify({ type: "agent-name", agentName: name, sessionId });
          appendFileSync(sessionFile, `${entry}\n`, "utf-8");
        }
      }).catch(() => {});
    }
  } catch {
    // Best-effort sync — don't break CodingX if external files are unwritable.
  }
}
