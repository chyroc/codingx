export function resolveProjectName(path: string): string {
  const claudeMarker = "/.claude/worktrees/";
  const claudeIdx = path.indexOf(claudeMarker);
  if (claudeIdx > 0) {
    const projectPath = path.slice(0, claudeIdx);
    const name = projectPath.split("/").filter(Boolean).at(-1);
    if (name) return name;
  }

  const parts = path.split("/").filter(Boolean);
  return parts.at(-1) || path || "codingx";
}

export function isClaudeWorktreePath(path: string): boolean {
  return path.includes("/.claude/worktrees/");
}
