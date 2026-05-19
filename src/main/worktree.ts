import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { ChatRequest, ProviderId } from "../shared/agent.js";

const execFileAsync = promisify(execFile);

const worktreeWords = [
  "amber",
  "bright",
  "clear",
  "delta",
  "kernel",
  "maple",
  "north",
  "orbit",
  "paper",
  "pixel",
  "quiet",
  "river",
  "signal",
  "silver",
  "steady",
  "swift"
];

export async function resolveAgentWorkdir(request: ChatRequest): Promise<ChatRequest> {
  if (request.runMode !== "worktree") return request;

  const sourceCwd = request.cwd?.trim();
  if (!sourceCwd) {
    throw new Error("A project directory is required to create a worktree.");
  }

  const branch = sanitizeBranch(request.branch || "HEAD");
  const worktreeCwd = await createProviderWorktree(request.provider, sourceCwd, branch);
  return { ...request, cwd: worktreeCwd };
}

async function createProviderWorktree(provider: ProviderId, sourceCwd: string, branch: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const targetPath = provider === "claude" ? claudeWorktreePath(sourceCwd) : codexWorktreePath(sourceCwd);
    if (await pathExists(targetPath)) continue;

    await createDetachedWorktree(sourceCwd, targetPath, branch);
    return targetPath;
  }

  throw new Error("Unable to allocate a unique worktree directory.");
}

function sanitizeBranch(branch: string): string {
  const cleanBranch = branch.trim();
  if (!cleanBranch) return "HEAD";
  if (cleanBranch.startsWith("-")) {
    throw new Error("Branch name cannot start with '-'.");
  }
  return cleanBranch;
}

function claudeWorktreePath(sourceCwd: string): string {
  return join(sourceCwd, ".claude", "worktrees", randomWordSlug());
}

function codexWorktreePath(sourceCwd: string): string {
  const hash = randomBytes(2).toString("hex");
  return join(homedir(), ".codex", "worktrees", hash, basename(sourceCwd));
}

function randomWordSlug(): string {
  const count = 3 + (randomBytes(1)[0] % 3);
  const words: string[] = [];
  for (let index = 0; index < count; index += 1) {
    words.push(worktreeWords[randomBytes(1)[0] % worktreeWords.length]);
  }
  return words.join("-");
}

async function createDetachedWorktree(sourceCwd: string, targetPath: string, branch: string): Promise<void> {
  await execFileAsync("git", ["rev-parse", "--show-toplevel"], { cwd: sourceCwd, timeout: 5000 });
  await mkdir(dirname(targetPath), { recursive: true });
  await execFileAsync("git", ["worktree", "add", "--detach", targetPath, branch], { cwd: sourceCwd, timeout: 30000 });
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
