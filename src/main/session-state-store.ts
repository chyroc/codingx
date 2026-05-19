import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LocalSession, ProviderId, SessionStatePatch } from "../shared/agent.js";

type StoredSessionState = {
  name?: string;
  pinnedAt?: number;
  archived?: boolean;
  unread?: boolean;
  running?: boolean;
  updatedAt?: number;
};

type SessionStateFile = {
  sessions: Record<string, StoredSessionState>;
};

const stateDir = join(homedir(), "\.codingx");
const stateFile = join(stateDir, "session-state.json");

export function applySessionStates(sessions: LocalSession[]): LocalSession[] {
  const states = readSessionStates();
  return sessions.map((session) => applySessionState(session, states[sessionStateKey(session.provider, session.id)]));
}

export function updateSessionState(provider: ProviderId, sessionId: string, patch: SessionStatePatch): StoredSessionState {
  const file = readSessionStateFile();
  const key = sessionStateKey(provider, sessionId);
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

  if ("running" in patch) {
    next.running = patch.running === true;
  }

  if (!next.name && !next.pinnedAt && !next.archived && !next.unread && !next.running) {
    delete file.sessions[key];
  } else {
    file.sessions[key] = next;
  }

  writeSessionStateFile(file);
  return next;
}

export function clearSessionState(provider: ProviderId, sessionId: string): void {
  const file = readSessionStateFile();
  delete file.sessions[sessionStateKey(provider, sessionId)];
  writeSessionStateFile(file);
}

function applySessionState(session: LocalSession, state: StoredSessionState | undefined): LocalSession {
  if (!state) return session;
  return {
    ...session,
    name: state.name ?? session.name,
    pinned: Boolean(state.pinnedAt),
    pinnedAt: state.pinnedAt,
    archived: Boolean(state.archived),
    unread: Boolean(state.unread),
    running: Boolean(state.running)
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
    const item = value as StoredSessionState;
    normalized[key] = {
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim() } : {}),
      ...(typeof item.pinnedAt === "number" ? { pinnedAt: item.pinnedAt } : {}),
      ...(item.archived === true ? { archived: true } : {}),
      ...(item.unread === true ? { unread: true } : {}),
      ...(item.running === true ? { running: true } : {}),
      ...(typeof item.updatedAt === "number" ? { updatedAt: item.updatedAt } : {})
    };
  }

  return normalized;
}

function sessionStateKey(provider: ProviderId, sessionId: string): string {
  return `${provider}:${sessionId}`;
}
