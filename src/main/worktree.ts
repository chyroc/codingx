import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, cp, mkdir } from "node:fs/promises";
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
  if (request.branchMode === "working") {
    await applyWorkingTreePatch(sourceCwd, worktreeCwd);
  }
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

async function applyWorkingTreePatch(sourceCwd: string, worktreeCwd: string): Promise<void> {
  const { stdout } = await execFileAsync("git", ["diff", "--binary", "HEAD"], {
    cwd: sourceCwd,
    timeout: 10000,
    maxBuffer: 50 * 1024 * 1024,
    encoding: "buffer"
  });
  const patch = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout));
  if (patch.toString("utf8").trim().length > 0) {
    await applyGitPatch(worktreeCwd, patch);
  }
  await copyUntrackedFiles(sourceCwd, worktreeCwd);
}

function applyGitPatch(cwd: string, patch: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["apply", "--binary", "--whitespace=nowarn"], { cwd, stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(stderr.trim() || `git apply exited with code ${code}`));
    });
    child.stdin.end(patch);
  });
}

async function copyUntrackedFiles(sourceCwd: string, worktreeCwd: string): Promise<void> {
  const { stdout } = await execFileAsync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
    cwd: sourceCwd,
    timeout: 10000,
    maxBuffer: 20 * 1024 * 1024,
    encoding: "buffer"
  });
  const output = Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout));
  const files = output
    .toString("utf8")
    .split("\0")
    .filter((path) => path && !path.startsWith("/") && !path.split(/[\\/]/).includes(".."));

  await Promise.all(
    files.map(async (file) => {
      const sourcePath = join(sourceCwd, file);
      const targetPath = join(worktreeCwd, file);
      await mkdir(dirname(targetPath), { recursive: true });
      await cp(sourcePath, targetPath, { recursive: true, force: false });
    })
  );
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
