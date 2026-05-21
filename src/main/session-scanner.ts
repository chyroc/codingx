import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import type { LocalSession, ProviderId, SessionImage, SessionItem, SessionTranscript, SessionTurn } from "../shared/agent.js";
import { applySessionStates } from "./session-state-store.js";

const transcriptCache = new Map<string, { filePath: string; mtime: number; transcript: SessionTranscript | null }>();

export function scanLocalSessions(limit = 50): LocalSession[] {
  const codex = scanCodexSessions(limit);
  const claude = scanClaudeSessions(limit);

  return applySessionStates(dedupeSessions([...codex, ...claude]))
    .sort((a, b) => {
      if (a.pinnedAt && b.pinnedAt) return b.pinnedAt - a.pinnedAt;
      if (a.pinnedAt) return -1;
      if (b.pinnedAt) return 1;
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, limit);
}

export function loadSessionTranscript(sessionId: string, provider: ProviderId, sourcePath?: string): SessionTranscript | null {
  try {
    const filePath = findSessionFile(sessionId, provider, sourcePath);
    if (!filePath) return null;
    const mtime = statSync(filePath).mtimeMs;
    const cacheKey = `${provider}:${sessionId}`;
    const cached = transcriptCache.get(cacheKey);
    if (cached && cached.filePath === filePath && cached.mtime === mtime) return cached.transcript;

    const transcript = provider === "codex" ? parseCodexTranscript(filePath) : parseClaudeTranscript(filePath);
    transcriptCache.set(cacheKey, { filePath, mtime, transcript });
    if (transcriptCache.size > 20) {
      const oldestKey = transcriptCache.keys().next().value;
      if (oldestKey) transcriptCache.delete(oldestKey);
    }
    return transcript;
  } catch {
    return null;
  }
}

function findSessionFile(sessionId: string, provider: ProviderId, sourcePath?: string): string | null {
  const directFile = findDirectSessionFile(sessionId, provider, sourcePath);
  if (directFile) return directFile;

  if (provider === "codex") {
    const sessionsDir = join(homedir(), ".codex", "sessions");
    return findLatestSessionFile(sessionsDir, 5, sessionId, parseCodexSession);
  }

  const projectsDir = join(homedir(), ".claude", "projects");
  return findLatestSessionFile(projectsDir, 3, sessionId, parseClaudeSession);
}

export function findLocalSessionFile(sessionId: string, provider: ProviderId): string | null {
  return findSessionFile(sessionId, provider);
}

function findDirectSessionFile(sessionId: string, provider: ProviderId, sourcePath?: string): string | null {
  if (!sourcePath || !sourcePath.endsWith(".jsonl")) return null;

  const allowedRoot = provider === "codex" ? join(homedir(), ".codex", "sessions") : join(homedir(), ".claude", "projects");
  if (!isPathInside(sourcePath, allowedRoot)) return null;

  try {
    const stat = statSync(sourcePath);
    if (!stat.isFile()) return null;

    const parsed = provider === "codex" ? parseCodexSession(sourcePath) : parseClaudeSession(sourcePath);
    return parsed?.id === sessionId ? sourcePath : null;
  } catch {
    return null;
  }
}

function isPathInside(candidatePath: string, rootPath: string): boolean {
  const candidate = resolve(candidatePath);
  const root = resolve(rootPath);
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

function scanCodexSessions(limit: number): LocalSession[] {
  const sessionsDir = join(homedir(), ".codex", "sessions");
  const results: LocalSession[] = [];

  try {
    const files = findJsonlFiles(sessionsDir, 4)
      .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, Math.max(limit * 4, limit));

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

  const names = readCodexSessionNames();
  for (const session of results) {
    const externalName = names.get(session.id);
    if (externalName) session.name = externalName;
  }

  return dedupeSessions(results).slice(0, limit);
}

function parseCodexSession(filePath: string): LocalSession | null {
  const lines = readInitialJsonlLines(filePath, 30, 8 * 1024 * 1024);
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
    name: null,
    sourcePath: filePath
  };
}

function parseCodexTranscript(filePath: string): SessionTranscript | null {
  const parsedLocal = parseCodexSession(filePath);
  if (!parsedLocal) return null;
  const local = applySessionStates([parsedLocal])[0] ?? parsedLocal;

  const turns: SessionTurn[] = [];
  let current: SessionTurn | null = null;
  let itemIndex = 0;
  const lines = readJsonlLines(filePath);

  const ensureTurn = (userText = ""): SessionTurn => {
    if (current) return current;
    current = {
      id: `turn-${turns.length + 1}`,
      userText: userText || local.preview || "(user query)",
      startedAt: local.createdAt,
      status: "running",
      items: []
    };
    turns.push(current);
    return current;
  };

  for (const line of lines) {
    let data: any;
    try {
      data = JSON.parse(line);
    } catch {
      continue;
    }

    const payload = data.payload ?? data;
    const timestamp = timestampMs(data.timestamp ?? payload?.timestamp ?? payload?.started_at ?? payload?.completed_at);

    if (data.type === "event_msg" && payload?.type === "user_message" && typeof payload.message === "string") {
      const text = cleanTranscriptText(payload.message);
      if (!text || isNoisyTranscriptText(text)) continue;
      current = {
        id: payload.turn_id || `turn-${turns.length + 1}`,
        userText: text,
        startedAt: timestamp,
        status: "running",
        items: []
      };
      turns.push(current);
      continue;
    }

    if (data.type === "event_msg" && payload?.type === "task_started") {
      const turn = ensureTurn();
      if (timestamp) turn.startedAt = timestamp;
      continue;
    }

    if (data.type === "event_msg" && payload?.type === "task_completed") {
      const turn = ensureTurn();
      turn.status = "completed";
      turn.completedAt = timestamp || Date.now();
      continue;
    }

    if (data.type === "event_msg" && payload?.type === "agent_message" && typeof payload.message === "string") {
      if (payload.phase === "final_answer") continue;
      const text = cleanTranscriptText(payload.message);
      if (!text || isNoisyTranscriptText(text)) continue;
      const turn = ensureTurn();
      turn.items.push({
        id: payload.id || `${turn.id}-item-${itemIndex++}`,
        kind: "reasoning",
        title: "推理",
        text: trimLong(text, 5000),
        status: "completed",
        timestamp
      });
      continue;
    }

    if (data.type === "event_msg" && payload?.type === "patch_apply_end") {
      const turn = ensureTurn();
      turn.items.push({
        id: `${turn.id}-item-${itemIndex++}`,
        kind: "file_change",
        title: payload.success === false ? "补丁应用失败" : "应用补丁",
        output: trimLong([payload.stdout, payload.stderr].filter(Boolean).join("\n") || summarizeChanges(payload.changes), 6000),
        status: payload.success === false ? "failed" : "completed",
        timestamp
      });
      continue;
    }

    if (data.type !== "response_item") continue;

    if (payload?.role === "user" && Array.isArray(payload.content)) {
      const text = extractCodexUserText(payload.content);
      if (text && !isNoisyTranscriptText(text) && isUsefulCodexPreview(text) && (!current || current.items.length > 0 || current.finalAnswer)) {
        current = {
          id: `turn-${turns.length + 1}`,
          userText: text,
          startedAt: timestamp,
          status: "running",
          items: []
        };
        turns.push(current);
      }
      continue;
    }

    if (payload?.role === "assistant" && Array.isArray(payload.content)) {
      const text = extractCodexAssistantText(payload.content);
      if (text) {
        const turn = ensureTurn();
        turn.finalAnswer = text;
        turn.status = "completed";
        turn.completedAt = timestamp || turn.completedAt;
      }
      continue;
    }

    if (payload?.type === "reasoning") {
      const text = trimLong(extractReasoningText(payload), 5000);
      const turn = ensureTurn();
      turn.items.push({
        id: payload.id || `${turn.id}-item-${itemIndex++}`,
        kind: "reasoning",
        title: "推理",
        text,
        status: "completed",
        timestamp
      });
      continue;
    }

    if (isCodexToolStart(payload)) {
      const turn = ensureTurn();
      const input = trimLong(stringifyUnknown(payload.arguments ?? payload.action ?? payload.query ?? payload.input), 6000);
      turn.items.push({
        id: payload.call_id || payload.id || `${turn.id}-item-${itemIndex++}`,
        kind: toolKind(payload.name || payload.type, input),
        title: toolTitle(payload.name || payload.type),
        input,
        status: "running",
        toolName: payload.name || payload.type,
        callId: payload.call_id || payload.id,
        timestamp
      });
      continue;
    }

    if (isCodexToolOutput(payload)) {
      const turn = ensureTurn();
      attachToolOutput(turn, payload.call_id || payload.id, stringifyUnknown(payload.output ?? payload.result ?? payload), timestamp);
    }
  }

  for (const turn of turns) {
    const lastAssistant = [...turn.items].reverse().find((item) => item.kind === "assistant")?.text;
    if (!turn.finalAnswer && lastAssistant) turn.finalAnswer = lastAssistant;
    if (turn.finalAnswer) turn.status = "completed";
    turn.items = turn.items.filter((item) => item.kind !== "assistant" || item.text !== turn.finalAnswer);
  }

  const visibleTurns = turns.filter((turn) => !isNoisyTranscriptText(turn.userText) && (turn.finalAnswer || turn.items.length > 0));

  return {
    id: local.id,
    provider: "codex",
    cwd: local.cwd,
    title: local.name || local.preview,
    createdAt: local.createdAt,
    updatedAt: local.updatedAt,
    turns: visibleTurns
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
      .slice(0, Math.max(limit * 4, limit));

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

  return dedupeSessions(results).slice(0, limit);
}

function parseClaudeSession(filePath: string): LocalSession | null {
  const lines = readInitialJsonlLines(filePath, 80, 8 * 1024 * 1024);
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

        if (!preview && !isClaudeImageMetadataMessage(data.message.content)) {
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

  const name = readClaudeSessionName(filePath);
  const stat = statSync(filePath);

  return {
    id: sessionId,
    provider: "claude",
    cwd,
    preview: preview || "(Claude session)",
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : stat.birthtimeMs,
    updatedAt: stat.mtimeMs,
    name,
    sourcePath: filePath
  };
}

function parseClaudeTranscript(filePath: string): SessionTranscript | null {
  const parsedLocal = parseClaudeSession(filePath);
  if (!parsedLocal) return null;
  const local = applySessionStates([parsedLocal])[0] ?? parsedLocal;

  const turns: SessionTurn[] = [];
  let current: SessionTurn | null = null;
  const toolTurnByCallId = new Map<string, SessionTurn>();
  let itemIndex = 0;
  const lines = readJsonlLines(filePath);

  const findCanonicalTitle = (): string => {
    const fallback = cleanClaudeUserDisplayText(local.preview) || local.preview;
    if (fallback && fallback !== "(Claude session)") return fallback;
    return local.preview || "(Claude session)";
  };

  for (const line of lines) {
    let data: any;
    try {
      data = JSON.parse(line);
    } catch {
      continue;
    }

    const timestamp = timestampMs(data.timestamp);

    if (data.type === "user" && data.message && !data.toolUseResult) {
      const content = data.message.content;
      if (isClaudeImageMetadataMessage(content)) {
        if (current) {
          const paths = Array.isArray(content)
            ? content.flatMap((item: any) => (isRecord(item) && typeof item.text === "string" ? collectImagePathsFromText(item.text) : []))
            : collectImagePathsFromText(String(content || ""));
          if (paths.length > 0) {
            const existing = current.userImages || [];
            let pathIdx = 0;
            for (const image of existing) {
              if (!image.path && pathIdx < paths.length) {
                image.path = paths[pathIdx++];
              }
            }
            for (; pathIdx < paths.length; pathIdx++) {
              existing.push({ path: paths[pathIdx] });
            }
            current.userImages = existing;
          }
        }
        continue;
      }

      if (data.isMeta) continue;

      const rawText = extractClaudeText(content);
      const cleanedText = cleanClaudeUserDisplayText(rawText);
      const textForTurn = cleanedText || rawText;

      const attachedPaths = typeof rawText === "string" ? collectAttachedFilePaths(rawText) : [];
      const inlinePaths = typeof rawText === "string" ? collectImagePathsFromText(rawText) : [];
      const fallbackPaths = [...attachedPaths, ...inlinePaths];
      const userImages = extractClaudeUserImages(content, fallbackPaths);
      if (userImages.length === 0 && fallbackPaths.length > 0) {
        for (const path of fallbackPaths) userImages.push({ path });
      }

      if (!textForTurn && userImages.length === 0) continue;

      current = {
        id: `turn-${turns.length + 1}`,
        userText: textForTurn || "[图片]",
        userImages: userImages.length > 0 ? userImages : undefined,
        startedAt: timestamp,
        status: "running",
        items: []
      };
      turns.push(current);
      continue;
    }

    if (data.type === "user" && data.message && data.toolUseResult && Array.isArray(data.message.content)) {
      for (const block of data.message.content) {
        if (!isRecord(block) || block.type !== "tool_result") continue;
        const callId = typeof block.tool_use_id === "string" ? block.tool_use_id : undefined;
        const targetTurn = callId ? toolTurnByCallId.get(callId) : undefined;
        if (!targetTurn) continue;
        const status: SessionItem["status"] = block.is_error ? "failed" : "completed";
        const output = stringifyUnknown(block.content ?? block.text ?? block);
        attachToolOutput(targetTurn, callId, output, timestamp, status);
      }
      continue;
    }

    if (data.type === "assistant" && data.message) {
      if (!current) continue;
      const turn = current;
      const content = data.message.content;
      if (!Array.isArray(content)) continue;

      const textBlocks: string[] = [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;

        if (block.type === "text" && typeof block.text === "string") {
          const text = cleanTranscriptText(block.text);
          if (text) textBlocks.push(text);
          continue;
        }

        if (block.type === "thinking" && typeof block.thinking === "string") {
          turn.items.push({
            id: `${turn.id}-item-${itemIndex++}`,
            kind: "reasoning",
            title: "思考",
            text: trimLong(cleanTranscriptText(block.thinking), 5000),
            status: "completed",
            timestamp
          });
          continue;
        }

        if (block.type === "tool_use") {
          const input = trimLong(stringifyUnknown(block.input), 6000);
          const id = block.id || `${turn.id}-item-${itemIndex++}`;
          turn.items.push({
            id,
            kind: toolKind(block.name, input),
            title: toolTitle(block.name),
            input,
            status: "running",
            toolName: block.name,
            callId: block.id,
            timestamp
          });
          if (block.id) toolTurnByCallId.set(block.id, turn);
          continue;
        }

        if (block.type === "tool_result") {
          attachToolOutput(turn, block.tool_use_id, stringifyUnknown(block.content ?? block), timestamp);
        }
      }

      if (textBlocks.length > 0) {
        turn.finalAnswer = textBlocks.join("\n\n");
        turn.completedAt = timestamp || turn.completedAt;
        turn.status = "completed";
      }
      continue;
    }

    if (data.type === "attachment") {
      const callId = typeof data.toolUseID === "string" ? data.toolUseID : undefined;
      if (!callId) continue;
      const targetTurn = toolTurnByCallId.get(callId);
      if (!targetTurn) continue;
      const output = [data.stdout, data.stderr, data.content].filter(Boolean).join("\n") || stringifyUnknown(data);
      const status: SessionItem["status"] = data.exitCode === 0 || data.exitCode === undefined ? "completed" : "failed";
      attachToolOutput(targetTurn, callId, output, timestamp, status);
    }
  }

  for (const turn of turns) {
    if (turn.finalAnswer) turn.status = "completed";
  }

  return {
    id: local.id,
    provider: "claude",
    cwd: local.cwd,
    title: local.name || findCanonicalTitle(),
    createdAt: local.createdAt,
    updatedAt: local.updatedAt,
    turns
  };
}

function dedupeSessions(sessions: LocalSession[]): LocalSession[] {
  const byId = new Map<string, LocalSession>();

  for (const session of sessions) {
    const key = `${session.provider}:${session.id}`;
    const existing = byId.get(key);
    if (!existing || session.updatedAt > existing.updatedAt) {
      byId.set(key, session);
    }
  }

  return [...byId.values()];
}

function readInitialJsonlLines(filePath: string, maxLines: number, maxBytes: number): string[] {
  const fd = openSync(filePath, "r");
  const chunkSize = 64 * 1024;
  const limit = Math.max(maxBytes, chunkSize);
  const collected: string[] = [];
  let pending = "";
  let totalRead = 0;
  let position = 0;

  try {
    const buffer = Buffer.alloc(chunkSize);
    while (collected.length < maxLines && totalRead < limit) {
      const bytesRead = readSync(fd, buffer, 0, chunkSize, position);
      if (bytesRead <= 0) break;
      position += bytesRead;
      totalRead += bytesRead;
      pending += buffer.subarray(0, bytesRead).toString("utf-8");
      let newlineIndex = pending.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = pending.slice(0, newlineIndex);
        pending = pending.slice(newlineIndex + 1);
        if (line) collected.push(line);
        if (collected.length >= maxLines) break;
        newlineIndex = pending.indexOf("\n");
      }
    }
    if (collected.length < maxLines && pending) collected.push(pending);
  } finally {
    closeSync(fd);
  }

  return collected;
}

function findLatestSessionFile(
  dir: string,
  maxDepth: number,
  sessionId: string,
  parser: (filePath: string) => LocalSession | null
): string | null {
  let best: { file: string; updatedAt: number } | null = null;

  for (const file of findJsonlFiles(dir, maxDepth)) {
    try {
      const parsed = parser(file);
      const basenameMatch = basename(file, ".jsonl") === sessionId || basename(file, ".jsonl").includes(sessionId);
      if (parsed?.id !== sessionId && !basenameMatch) continue;

      const updatedAt = statSync(file).mtimeMs;
      if (!best || updatedAt > best.updatedAt) {
        best = { file, updatedAt };
      }
    } catch {
      // Skip corrupt or partially-written session files.
    }
  }

  return best?.file ?? null;
}

function extractClaudePreview(content: unknown): string {
  const candidates: string[] = [];
  let hasImage = false;
  if (typeof content === "string") {
    candidates.push(content);
  } else if (Array.isArray(content)) {
    for (const item of content) {
      if (!isRecord(item)) continue;
      if (item.type === "text" && typeof item.text === "string") candidates.push(item.text);
      if (item.type === "image") hasImage = true;
    }
  }

  for (const raw of candidates) {
    const cleaned = cleanClaudeUserDisplayText(raw);
    if (!cleaned) continue;
    const text = normalizePreview(cleaned);
    if (isUsefulClaudePreview(text)) return text.slice(0, 120);
  }

  for (const raw of candidates) {
    const text = normalizePreview(raw);
    if (isUsefulClaudePreview(text)) return text.slice(0, 120);
  }

  if (hasImage) return "[图片]";
  return "";
}

function extractClaudeText(content: unknown): string {
  if (typeof content === "string") return cleanTranscriptText(content);

  if (Array.isArray(content)) {
    return cleanTranscriptText(
      content
        .map((item) => (isRecord(item) && item.type === "text" && typeof item.text === "string" ? item.text : ""))
        .filter(Boolean)
        .join("\n\n")
    );
  }

  return "";
}

function cleanClaudeUserDisplayText(raw: string): string {
  if (!raw) return "";
  let text = raw;
  text = text.replace(/\[Image\s+#\d+\]/g, "");
  text = text.replace(/\[Image:\s*source:[^\]]+\]/g, "");
  text = text.replace(/<command-message>[^<]*<\/command-message>\s*/g, "");
  text = text.replace(/<command-name>\/?([^<]+)<\/command-name>\s*/g, "[$$$1](skill) ");
  text = text.replace(/<command-args>\s*([\s\S]*?)\s*<\/command-args>/g, "$1");
  text = text.replace(/\n+Attached files:\n[\s\S]*$/m, "");
  return text.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function isClaudeImageMetadataMessage(content: unknown): boolean {
  if (typeof content === "string") {
    return /^\s*\[Image:\s*source:[^\]]+\]\s*$/.test(content);
  }
  if (!Array.isArray(content) || content.length === 0) return false;
  return content.every((item) => {
    if (!isRecord(item)) return false;
    if (item.type !== "text" || typeof item.text !== "string") return false;
    return /^\s*\[Image:\s*source:[^\]]+\]\s*$/.test(item.text);
  });
}

function collectImagePathsFromText(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/\[Image:\s*source:\s*([^\]]+)\]/g)) {
    const candidate = match[1].trim();
    if (candidate) paths.push(candidate);
  }
  return paths;
}

function collectAttachedFilePaths(text: string): string[] {
  const block = text.match(/\n+Attached files:\n([\s\S]*)$/m);
  if (!block) return [];
  const paths: string[] = [];
  for (const line of block[1].split("\n")) {
    const match = line.match(/^\s*\d+\.\s+.+?\s+-\s+(.+\S)\s*$/);
    if (match) paths.push(match[1]);
  }
  return paths;
}

function extractClaudeUserImages(content: unknown, fallbackPaths: string[]): SessionImage[] {
  const images: SessionImage[] = [];
  const paths = [...fallbackPaths];

  const consumePath = (): string | undefined => paths.shift();

  if (Array.isArray(content)) {
    for (const item of content) {
      if (!isRecord(item)) continue;
      if (item.type === "image" && isRecord(item.source)) {
        const source = item.source as Record<string, unknown>;
        const mediaType = typeof source.media_type === "string" ? source.media_type : undefined;
        const data = typeof source.data === "string" ? source.data : "";
        const candidatePath = consumePath();
        images.push({
          path: candidatePath,
          dataUrl: data ? `data:${mediaType || "image/png"};base64,${data}` : undefined,
          mediaType
        });
      }
    }
  }

  return images;
}

function extractCodexUserText(content: unknown[]): string {
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === "input_text" && typeof item.text === "string") {
      parts.push(item.text);
    } else if (typeof item.text === "string" && item.type !== "input_image") {
      parts.push(item.text);
    }
  }
  return normalizePreview(parts.join("\n"));
}

function extractCodexAssistantText(content: unknown[]): string {
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === "output_text" && typeof item.text === "string") {
      parts.push(item.text);
    } else if (typeof item.text === "string" && item.type !== "input_text") {
      parts.push(item.text);
    }
  }
  return cleanTranscriptText(parts.join("\n\n"));
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null;
}

function extractReasoningText(payload: any): string {
  if (typeof payload.summary_text === "string") return cleanTranscriptText(payload.summary_text);
  if (typeof payload.text === "string") return cleanTranscriptText(payload.text);
  if (Array.isArray(payload.summary)) {
    return cleanTranscriptText(payload.summary.map((item: any) => item?.text || item).filter(Boolean).join("\n"));
  }
  return "";
}

function isCodexToolStart(payload: any): boolean {
  return Boolean(
    payload &&
      (payload.type === "function_call" ||
        payload.type === "custom_tool_call" ||
        payload.type === "web_search_call" ||
        payload.type === "tool_search_call")
  );
}

function isCodexToolOutput(payload: any): boolean {
  return Boolean(
    payload &&
      (payload.type === "function_call_output" ||
        payload.type === "custom_tool_call_output" ||
        payload.type === "web_search_output" ||
        payload.type === "tool_search_output")
  );
}

function attachToolOutput(turn: SessionTurn, callId: string | undefined, output: string, timestamp?: number, status: SessionItem["status"] = "completed") {
  const trimmed = trimLong(output, 7000);
  const item = callId ? [...turn.items].reverse().find((candidate) => candidate.callId === callId || candidate.id === callId) : undefined;
  if (item) {
    item.output = [item.output, trimmed].filter(Boolean).join("\n");
    item.status = status;
    item.timestamp = timestamp || item.timestamp;
    return;
  }

  turn.items.push({
    id: `${turn.id}-tool-output-${turn.items.length}`,
    kind: "tool",
    title: "工具输出",
    output: trimmed,
    status,
    callId,
    timestamp
  });
}

function toolKind(name: string | undefined, input?: string): SessionItem["kind"] {
  const normalized = (name || "").toLowerCase();
  const normalizedInput = (input || "").toLowerCase();
  if (normalizedInput.includes("apply_patch") || normalizedInput.includes("*** update file:") || normalizedInput.includes("*** add file:") || normalizedInput.includes("*** delete file:")) return "file_change";
  if (normalized.includes("apply_patch") || normalized.includes("patch")) return "file_change";
  if (normalized.includes("exec") || normalized.includes("bash") || normalized.includes("terminal") || normalized.includes("command") || normalized.includes("stdin")) return "command";
  if (normalized.includes("agent") || normalized.includes("task")) return "subagent";
  return "tool";
}

function toolTitle(name: string | undefined): string {
  if (!name) return "工具调用";
  if (name === "functions.exec_command") return "Terminal";
  if (name === "functions.write_stdin") return "Terminal output";
  if (name === "apply_patch") return "Apply patch";
  return name.replace(/^functions\./, "").replace(/^mcp__/, "").replace(/__/g, " / ");
}

function summarizeChanges(changes: unknown): string {
  if (!changes || !Array.isArray(changes)) return "";
  return changes.map((item) => stringifyUnknown(item)).join("\n");
}

function timestampMs(value: unknown): number | undefined {
  if (typeof value === "number") return value > 10_000_000_000 ? value : value * 1000;
  if (typeof value !== "string" || !value) return undefined;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

function cleanTranscriptText(text: string): string {
  return text.trim().replace(/\n{4,}/g, "\n\n\n");
}

function isNoisyTranscriptText(text: string): boolean {
  const normalized = normalizePreview(text);
  return Boolean(
    !normalized ||
      normalized === "Warning: apply_patch was requested via exec_command. Use the apply_patch tool instead of exec_command." ||
      normalized.startsWith("Warning: apply_patch was requested via exec_command.") ||
      normalized.startsWith("# AGENTS.md instructions") ||
      normalized.startsWith("<environment_context>") ||
      normalized.startsWith("<skill>") ||
      /^<image>\s*<\/image>$/i.test(normalized)
  );
}

function trimLong(text: string | undefined, maxLength: number): string {
  if (!text) return "";
  const cleaned = cleanTranscriptText(text);
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength)}\n... 已截断 ${cleaned.length - maxLength} 个字符`;
}

function stringifyUnknown(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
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
  return Boolean(text && !text.startsWith("<") && !text.startsWith("/"));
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

function readCodexSessionNames(): Map<string, string> {
  const names = new Map<string, string>();
  try {
    const indexPath = join(homedir(), ".codex", "session_index.jsonl");
    const content = readFileSync(indexPath, "utf-8");
    for (const line of content.split("\n")) {
      if (!line) continue;
      try {
        const data = JSON.parse(line);
        if (typeof data.id === "string" && typeof data.thread_name === "string" && data.thread_name.trim()) {
          names.set(data.id, data.thread_name.trim());
        }
      } catch {
        // Skip malformed lines.
      }
    }
  } catch {
    // File does not exist or cannot be read.
  }
  return names;
}

function readJsonlLines(filePath: string, maxBytes = 64 * 1024 * 1024): string[] {
  const fd = openSync(filePath, "r");
  const chunkSize = 256 * 1024;
  const collected: string[] = [];
  let pending = "";
  let position = 0;
  let totalRead = 0;

  try {
    const buffer = Buffer.alloc(chunkSize);
    while (totalRead < maxBytes) {
      const bytesRead = readSync(fd, buffer, 0, chunkSize, position);
      if (bytesRead <= 0) break;
      position += bytesRead;
      totalRead += bytesRead;
      pending += buffer.subarray(0, bytesRead).toString("utf-8");
      let newlineIndex = pending.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = pending.slice(0, newlineIndex);
        pending = pending.slice(newlineIndex + 1);
        if (line) collected.push(line);
        newlineIndex = pending.indexOf("\n");
      }
    }
    if (pending) collected.push(pending);
  } finally {
    closeSync(fd);
  }

  return collected;
}

function readTailJsonlLines(filePath: string, maxBytes = 4096): string[] {
  const fd = openSync(filePath, "r");
  try {
    const fileSize = statSync(filePath).size;
    if (fileSize === 0) return [];
    const readSize = Math.min(maxBytes, fileSize);
    const buffer = Buffer.alloc(readSize);
    readSync(fd, buffer, 0, readSize, fileSize - readSize);
    const text = buffer.toString("utf-8");
    const lines = text.split("\n").filter(Boolean);
    // First line may be partial if we didn't start at a line boundary
    if (fileSize > readSize) lines.shift();
    return lines;
  } finally {
    closeSync(fd);
  }
}

function readClaudeSessionName(filePath: string): string | null {
  try {
    const tailLines = readTailJsonlLines(filePath, 8192);
    let name: string | null = null;
    for (const line of tailLines) {
      try {
        const data = JSON.parse(line);
        if (data.type === "agent-name" && typeof data.agentName === "string" && data.agentName.trim()) {
          name = data.agentName.trim();
        }
      } catch {
        // Skip malformed lines.
      }
    }
    return name;
  } catch {
    return null;
  }
}
