import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { LocalSession } from "../shared/agent.js";

export function scanLocalSessions(limit = 50): LocalSession[] {
  const codex = scanCodexSessions(limit);
  const claude = scanClaudeSessions(limit);

  return [...codex, ...claude].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

function scanCodexSessions(limit: number): LocalSession[] {
  const sessionsDir = join(homedir(), ".codex", "sessions");
  const results: LocalSession[] = [];

  try {
    const files = findJsonlFiles(sessionsDir, 4)
      .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);

    for (const { path } of files) {
      try {
        const session = parseCodexSession(path);
        if (session) results.push(session);
      } catch {
        // Skip corrupt or partially-written session files.
      }
    }
  } catch {
    // No local Codex sessions directory.
  }

  return results;
}

function parseCodexSession(filePath: string): LocalSession | null {
  const content = readFileSync(filePath, "utf-8");
  const lines = content.split("\n").filter(Boolean);
  if (lines.length === 0) return null;

  let id = "";
  let cwd = "";
  let timestamp = "";
  let preview = "";

  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    try {
      const data = JSON.parse(lines[i]);
      const payload = data.payload ?? data;

      if (data.type === "session_meta") {
        id = typeof payload.id === "string" ? payload.id : "";
        cwd = typeof payload.cwd === "string" ? payload.cwd : "";
        timestamp = typeof payload.timestamp === "string" ? payload.timestamp : typeof data.timestamp === "string" ? data.timestamp : "";
      }

      if (data.type === "response_item" && !preview && payload.role === "user" && Array.isArray(payload.content)) {
        for (const item of payload.content) {
          if (item?.type === "input_text" && typeof item.text === "string") {
            const text = normalizePreview(item.text);
            if (isUsefulCodexPreview(text)) {
              preview = text.slice(0, 120);
              break;
            }
          }
        }
      }

      if (id && preview) break;
    } catch {
      // Skip malformed JSONL rows.
    }
  }

  if (!id) return null;

  const stat = statSync(filePath);
  const createdAt = timestamp ? new Date(timestamp).getTime() : stat.birthtimeMs;

  return {
    id,
    provider: "codex",
    cwd,
    preview: preview || basename(cwd || filePath, ".jsonl"),
    createdAt: Number.isFinite(createdAt) ? createdAt : stat.birthtimeMs,
    updatedAt: stat.mtimeMs,
    name: null
  };
}

function scanClaudeSessions(limit: number): LocalSession[] {
  const projectsDir = join(homedir(), ".claude", "projects");
  const allFiles: string[] = [];
  const results: LocalSession[] = [];

  try {
    for (const project of readdirSync(projectsDir)) {
      const projectPath = join(projectsDir, project);
      try {
        const stat = statSync(projectPath);
        if (stat.isDirectory()) {
          allFiles.push(...readdirSync(projectPath).filter((file) => file.endsWith(".jsonl")).map((file) => join(projectPath, file)));
        } else if (project.endsWith(".jsonl")) {
          allFiles.push(projectPath);
        }
      } catch {
        // Skip unreadable project entries.
      }
    }

    const files = allFiles
      .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit);

    for (const { path } of files) {
      try {
        const session = parseClaudeSession(path);
        if (session) results.push(session);
      } catch {
        // Skip corrupt or partially-written session files.
      }
    }
  } catch {
    // No local Claude projects directory.
  }

  return results;
}

function parseClaudeSession(filePath: string): LocalSession | null {
  const content = readFileSync(filePath, "utf-8");
  const lines = content.split("\n").filter(Boolean);
  if (lines.length === 0) return null;

  let sessionId = "";
  let cwd = "";
  let preview = "";
  let createdAt = 0;

  for (let i = 0; i < Math.min(lines.length, 80); i++) {
    try {
      const data = JSON.parse(lines[i]);

      if (data.type === "user" && data.message && !data.isMeta && !data.toolUseResult) {
        if (!cwd && typeof data.cwd === "string") cwd = data.cwd;
        if (!sessionId && typeof data.sessionId === "string") sessionId = data.sessionId;
        if (!createdAt && typeof data.timestamp === "string") createdAt = new Date(data.timestamp).getTime();

        if (!preview) {
          preview = extractClaudePreview(data.message.content);
        }
      }

      if (data.type === "last-prompt" && typeof data.sessionId === "string") {
        sessionId = sessionId || data.sessionId;
      }

      if (preview && cwd) break;
    } catch {
      // Skip malformed JSONL rows.
    }
  }

  if (!sessionId) sessionId = basename(filePath, ".jsonl");
  if (!cwd) cwd = cwdFromClaudeProjectPath(filePath);

  const stat = statSync(filePath);

  return {
    id: sessionId,
    provider: "claude",
    cwd,
    preview: preview || "(Claude session)",
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : stat.birthtimeMs,
    updatedAt: stat.mtimeMs,
    name: null
  };
}

function extractClaudePreview(content: unknown): string {
  if (typeof content === "string") {
    const text = normalizePreview(content);
    return isUsefulClaudePreview(text) ? text.slice(0, 120) : "";
  }

  if (Array.isArray(content)) {
    for (const item of content) {
      if (item?.type === "text" && typeof item.text === "string") {
        const text = normalizePreview(item.text);
        if (isUsefulClaudePreview(text)) return text.slice(0, 120);
      }
    }
  }

  return "";
}

function normalizePreview(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function isUsefulCodexPreview(text: string): boolean {
  return Boolean(
    text &&
      text.length < 500 &&
      !text.startsWith("<") &&
      !text.startsWith("#") &&
      !text.startsWith("```") &&
      !text.startsWith("You are") &&
      !/^(permissions|apps|skills|plugins|environment)/i.test(text)
  );
}

function isUsefulClaudePreview(text: string): boolean {
  return Boolean(text && !text.startsWith("<") && !text.startsWith("[Image") && !text.startsWith("/"));
}

function cwdFromClaudeProjectPath(filePath: string): string {
  const dirName = basename(filePath.replace(/\/[^/]+\.jsonl$/, ""));
  return dirName.startsWith("-") ? dirName.replace(/^-/, "/").replace(/-/g, "/") : "";
}

function findJsonlFiles(dir: string, maxDepth: number): string[] {
  if (maxDepth <= 0) return [];

  const results: string[] = [];
  try {
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      try {
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          results.push(...findJsonlFiles(fullPath, maxDepth - 1));
        } else if (entry.endsWith(".jsonl")) {
          results.push(fullPath);
        }
      } catch {
        // Skip unreadable entries.
      }
    }
  } catch {
    // Directory does not exist or cannot be read.
  }

  return results;
}
