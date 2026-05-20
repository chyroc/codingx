---
name: codingx-launch
description: Use when the user asks to start, run, boot, restart, or verify the CodingX Electron development app in this repository. Trigger for phrases like "启动 app", "本地启动一下", "run the app", "open CodingX", or when debugging whether the renderer, Electron window, or automation server is up. This skill covers dependency checks, clean install choices, dev-server startup, port discovery, process verification, health checks, and common startup failures.
---

# CodingX Launch

Use this skill from the CodingX repository root. The app is an Electron desktop client with a Vite renderer and an optional automation HTTP server.

## Preconditions

Before non-trivial development or startup diagnosis, read `docs/development-context.md`. It documents the dev script behavior, local data stores, IPC boundaries, and UI fidelity rules.

Use the project-local scripts instead of hand-running Vite or Electron separately unless you are isolating a failure:

```bash
npm run dev
```

## Dependency Check

First check whether Node, npm, and dependencies are available:

```bash
node -v
npm -v
test -d node_modules && echo node_modules_present || echo node_modules_missing
```

If `node_modules` is missing, prefer the lockfile-preserving install:

```bash
npm ci
```

If `npm ci` fails for a local registry or lockfile reason, use:

```bash
npm install
```

After any install, check `git status --short`. If the only change is lockfile metadata churn caused by installation and the user's request was only to start the app, do not commit that churn. Restore only changes you made and do not discard unrelated user work.

If `node` or `npm` is not visible in the Codex shell, try a login shell or the local nvm Node path documented in `docs/development-context.md`, for example:

```bash
PATH=npm run dev
```

If `node` is not found, source your nvm setup or use the full path to the installed Node binary.

## Start Workflow

Start the app with a long-running terminal session:

```bash
npm run dev
```

The script performs these steps:

1. Picks an available renderer port starting at `5173`, unless `CODINGX_DEV_PORT` is set.
2. Enables automation by default with `CODINGX_AUTOMATION=1`.
3. Picks an available automation port starting at `47321`, unless `CODINGX_AUTOMATION_PORT` is set.
4. Typechecks/builds the Electron main process with `tsc -p tsconfig.electron.json`.
5. Starts Vite on `127.0.0.1`.
6. Waits for the renderer TCP port.
7. Starts Electron with `VITE_DEV_SERVER_URL` pointing at the chosen renderer URL.

Expected startup output includes lines like:

```text
[dev] instance dev-xxxxxxxx
[dev] renderer http://127.0.0.1:5173
[dev] automation http://127.0.0.1:47321
VITE v... ready
```

On a fresh install, Electron may print `Downloading Electron binary...`; wait for it to finish. Do not report failure only because the download takes time.

## Verification

Confirm the renderer responds:

```bash
curl -sS -I http://127.0.0.1:5173/ | head
```

Use the actual renderer port from startup output if it is not `5173`.

Confirm automation if enabled:

```bash
curl -sS http://127.0.0.1:47321/automation/health
```

Use the actual automation port from startup output if it is not `47321`. A healthy response includes `"status":"ok"` and a list of automation commands.

Confirm Electron is running:

```bash
ps aux | rg 'node_modules/electron|scripts/dev.mjs|vite' | rg -v rg
```

Report the renderer URL, automation URL, and whether Electron processes are present. If the app window is important and the in-app Browser plugin is available, use it for local web targets; use desktop automation only when the user needs macOS window-level confirmation.

## Restarting Or Pinning Ports

To force a renderer port:

```bash
CODINGX_DEV_PORT=5173 npm run dev
```

To force an automation port:

```bash
CODINGX_AUTOMATION_PORT=47321 npm run dev
```

To disable automation:

```bash
CODINGX_AUTOMATION=0 npm run dev
```

If a previous dev session is still running, either keep it and report its URLs, or stop only the matching `npm run dev` session you started. Do not kill unrelated Electron apps such as Codex or other user apps.

## Common Failures

- `node_modules_missing`: run `npm ci` first, then retry `npm run dev`.
- `Invalid port`: check `CODINGX_DEV_PORT` or `CODINGX_AUTOMATION_PORT`; they must be integers from 1 to 65535.
- Renderer timeout: inspect the Vite output and retry after freeing the selected port or unsetting the pinned port.
- Electron starts but renderer is blank: confirm `VITE_DEV_SERVER_URL` was set by `scripts/dev.mjs`; main-process, preload, IPC, and Electron window changes require restarting Electron.
- Automation root returns `Not found`: this is normal. Use `/automation/health`.
- Claude runtime unavailable: the app can still start, but Claude chat needs `ANTHROPIC_API_KEY` or another supported Claude Agent SDK auth mode.
- Codex runtime unavailable: the app can still start, but Codex chat needs the bundled `@openai/codex` package installed and normal Codex CLI authentication.

## Response Template

When startup succeeds, answer concisely:

```text
App 已启动。

- Renderer: http://127.0.0.1:<port>/
- Automation: http://127.0.0.1:<port>/automation/health
- Electron 进程已确认在运行
- 工作区状态: <clean 或列出相关变更>
```

When startup fails, include the failing command, the exact error line, and the next concrete command to try.
