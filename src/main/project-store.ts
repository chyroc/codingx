import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, normalize, sep } from "node:path";
import type { ProjectInfo } from "../shared/agent.js";
import { isClaudeWorktreePath, resolveProjectName } from "../shared/worktree-path.js";

const configDir = join(homedir(), "\.codingx");
const projectsFile = join(configDir, "projects.json");

type ProjectsConfig = {
  projects: string[];
};

export async function listProjects(defaultPath: string): Promise<ProjectInfo[]> {
  const normalizedDefault = normalizeProjectPath(defaultPath);
  const paths = await readProjectPaths(normalizedDefault);
  return visibleProjectPaths(paths, normalizedDefault).map(projectInfoFromPath);
}

export async function addProjectPath(path: string, defaultPath: string): Promise<ProjectInfo[]> {
  const normalizedDefault = normalizeProjectPath(defaultPath);
  const paths = await readProjectPaths(normalizedDefault);
  const normalized = normalizeProjectPath(path);
  const next = [normalized, ...paths.filter((item) => item !== normalized)];
  await writeProjectPaths(next);
  return visibleProjectPaths(next, normalizedDefault).map(projectInfoFromPath);
}

async function readProjectPaths(defaultPath: string): Promise<string[]> {
  try {
    const raw = await readFile(projectsFile, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ProjectsConfig>;
    const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
    const paths = cleanupStoredProjectPaths(projects.filter((item): item is string => typeof item === "string" && item.trim().length > 0), defaultPath);

    if (paths.length !== projects.length || paths.some((path, index) => path !== projects[index])) {
      await writeProjectPaths(paths);
    }

    return paths;
  } catch {
    await writeProjectPaths([]);
    return [];
  }
}

async function writeProjectPaths(projects: string[]): Promise<void> {
  await mkdir(configDir, { recursive: true });
  await writeFile(projectsFile, `${JSON.stringify({ projects: uniquePaths(projects) }, null, 2)}\n`, "utf-8");
}

function uniquePaths(projects: string[]): string[] {
  return [...new Set(projects.map(normalizeProjectPath))];
}

function cleanupStoredProjectPaths(projects: string[], defaultPath: string): string[] {
  return uniquePaths(projects).filter((project) => !isTransientDuplicateProject(project, defaultPath));
}

function visibleProjectPaths(projects: string[], defaultPath: string): string[] {
  return uniquePaths([defaultPath, ...projects]).filter(
    (project) => project === defaultPath || !isVisibleDuplicateProject(project, defaultPath)
  );
}

function isTransientDuplicateProject(project: string, defaultPath: string): boolean {
  return isSameDefaultProject(project, defaultPath) && isCodexWorktreeProjectPath(project);
}

function isVisibleDuplicateProject(project: string, defaultPath: string): boolean {
  return (
    isSameDefaultProject(project, defaultPath) &&
    (isCodexWorktreeProjectPath(project) || isCodexWorktreeProjectPath(defaultPath))
  );
}

function isSameDefaultProject(project: string, defaultPath: string): boolean {
  return project !== defaultPath && resolveProjectName(project) === resolveProjectName(defaultPath);
}

function isCodexWorktreeProjectPath(path: string): boolean {
  const normalized = normalizeProjectPath(path);
  const worktreesRoot = normalizeProjectPath(join(homedir(), ".codex", "worktrees"));
  return normalized === worktreesRoot || normalized.startsWith(`${worktreesRoot}${sep}`) || isClaudeWorktreePath(normalized);
}

function normalizeProjectPath(path: string): string {
  return normalize(path.trim());
}

function projectInfoFromPath(path: string): ProjectInfo {
  return {
    path,
    name: resolveProjectName(path)
  };
}
