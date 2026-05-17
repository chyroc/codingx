import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, normalize } from "node:path";
import type { ProjectInfo } from "../shared/agent.js";

const configDir = join(homedir(), "\.codingx");
const projectsFile = join(configDir, "projects.json");

type ProjectsConfig = {
  projects: string[];
};

export async function listProjects(defaultPath: string): Promise<ProjectInfo[]> {
  const paths = await readProjectPaths(defaultPath);
  return paths.map(projectInfoFromPath);
}

export async function addProjectPath(path: string, defaultPath: string): Promise<ProjectInfo[]> {
  const paths = await readProjectPaths(defaultPath);
  const normalized = normalizeProjectPath(path);
  const next = [normalized, ...paths.filter((item) => item !== normalized)];
  await writeProjectPaths(next);
  return next.map(projectInfoFromPath);
}

async function readProjectPaths(defaultPath: string): Promise<string[]> {
  const normalizedDefault = normalizeProjectPath(defaultPath);

  try {
    const raw = await readFile(projectsFile, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ProjectsConfig>;
    const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
    const paths = uniquePaths(projects.filter((item): item is string => typeof item === "string" && item.trim().length > 0));

    if (!paths.includes(normalizedDefault)) {
      paths.unshift(normalizedDefault);
      await writeProjectPaths(paths);
    }

    return paths;
  } catch {
    const initial = [normalizedDefault];
    await writeProjectPaths(initial);
    return initial;
  }
}

async function writeProjectPaths(projects: string[]): Promise<void> {
  await mkdir(configDir, { recursive: true });
  await writeFile(projectsFile, `${JSON.stringify({ projects: uniquePaths(projects) }, null, 2)}\n`, "utf-8");
}

function uniquePaths(projects: string[]): string[] {
  return [...new Set(projects.map(normalizeProjectPath))];
}

function normalizeProjectPath(path: string): string {
  return normalize(path.trim());
}

function projectInfoFromPath(path: string): ProjectInfo {
  return {
    path,
    name: basename(path) || path
  };
}
