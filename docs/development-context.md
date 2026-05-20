# CodingX Development Context

This document is the onboarding entrypoint for developers who do not know the project history. It captures the current product goal, local data contracts, agent integration boundaries, and UI rules that have been established while iterating on the app.

## Product Goal

CodingX is an Electron desktop chat client for local coding agents. It aims to feel like the Codex desktop app while supporting both:

- Codex through the local `codex app-server --listen stdio://` protocol.
- Claude through `@anthropic-ai/claude-agent-sdk`.

The visual target is a high-fidelity Codex-like macOS app: native window controls, left session sidebar, compact composer, Codex-style popovers, hidden scrollbars, and restrained spacing. When copying Codex UI, prefer exact proportions and behavior over inventing a new design.

## Run And Verify

Use the project-local scripts:

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

`npm run dev` supports running multiple development instances at the same time. It automatically picks an available Vite port starting at `5173`, passes the matching `VITE_DEV_SERVER_URL` to Electron, and isolates Electron `userData` per dev instance. Local dev enables the UI automation HTTP protocol by default with `CODINGX_AUTOMATION=1` and picks an available automation port starting at `47321`. To pin ports manually, set `CODINGX_DEV_PORT` or `CODINGX_AUTOMATION_PORT`; to disable automation, set `CODINGX_AUTOMATION=0`.

On this machine, Node is commonly available through:

```bash
PATH=npm run typecheck
PATH=npm run build
```

`npm run build` can print existing HeroUI CSS minify warnings. Treat those as non-blocking only when the build exits successfully.

Main-process, preload, IPC, or Electron window changes require restarting Electron. Vite hot reload only refreshes renderer code.

## Source Map

- `src/main/main.ts`: Electron app lifecycle, BrowserWindow setup, IPC handlers, project/branch/settings/session routes.
- `src/main/agents/codex.ts`: Codex adapter using the app-server JSON-RPC protocol.
- `src/main/agents/claude.ts`: Claude adapter using `@anthropic-ai/claude-agent-sdk`.
- `src/main/worktree.ts`: Local/new-worktree working directory resolution before an agent request runs.
- `src/main/session-scanner.ts`: Local Codex and Claude session discovery plus transcript parsing.
- `src/main/session-state-store.ts`: App-owned session UI state such as pinned, unread, running, archived, and custom names.
- `src/main/settings-store.ts`: App settings, agent launch profiles, legacy settings migration, and shortcut settings.
- `src/main/project-store.ts`: Persisted project directory list.
- `src/shared/agent.ts`: Shared request, session, transcript, and settings types.
- `src/preload.ts` and `src/preload-api.d.ts`: Renderer-safe API exposed as `window.codingx`.
- `src/renderer/App.tsx`: Current renderer implementation and most UI behavior.
- `src/renderer/styles.css`: Codex-like visual system and layout details.

## Local Data Stores

The app owns these files under `~/\.codingx`:

- `~/\.codingx/projects.json`: configured local project directories. The current workspace is included as a fallback project.
- `~/\.codingx/agent-settings.json`: agent launch profiles and keyboard shortcut bindings.
- `~/\.codingx/session-state.json`: app UI state for sessions. Keys are `${provider}:${sessionId}`.

The app reads agent-owned session data from:

- `~/.codex/sessions`: Codex JSONL sessions and rollout/sub-agent files.
- `~/.claude/projects`: Claude Code JSONL sessions.

Do not duplicate entire upstream session files into app-owned storage. Keep app-owned state limited to UI metadata that cannot be represented in the upstream session files.

## IPC Contract

Register IPC handlers before creating the BrowserWindow. Missing handler registration previously caused settings saves to fail with `No handler registered for 'settings:update'`.

Current preload API:

- `agent:chat`: run a Claude or Codex request.
- `agent:chunk`: stream status, tool, assistant, error, and done chunks to the renderer.
- `agent:runtime-status`: detect local agent runtime availability.
- `projects:list`, `projects:add-directory`: project selector data.
- `branches:list`, `branches:checkout`, `branches:create`: git branch selector data.
- `settings:get`, `settings:update`: persisted settings.
- `sessions:scan-local`: scan local Codex and Claude sessions.
- `sessions:load-transcript`: load one unified transcript lazily.
- `sessions:update-state`: update app-owned session state.
- `sessions:open-in-finder`: reveal a session file or working directory.

When adding renderer features, update both `src/preload.ts` and `src/preload-api.d.ts`.

## Agent Request Model

`ChatRequest` in `src/shared/agent.ts` is the source of truth. It carries:

- `provider`: `codex` or `claude`.
- `prompt`, `cwd`, optional `sessionId`.
- Launch selection: `launchProfileId`, which points at a configured Claude or Codex launch profile.
- Model settings: `model`, `effort`; launch profile values take precedence when a profile is selected.
- Permission settings: `permissionMode`.
- Run location: `runMode`, `branch`, `branchMode`.
- Provider environment overrides: `env`, filled by the main process from the selected launch profile.

Settings from `~/\.codingx/agent-settings.json` store multiple Claude and Codex launch profiles. Each profile owns its command, args, model, effort, and env. `providerEnvFromSettings` now derives process env only from the selected profile; old provider-level `env` entries are migrated into a default profile when settings are read.

## Permissions

The UI exposes three permission modes and must keep their labels and color treatment aligned with Codex:

- Default permission: cautious mode.
- Auto review: intermediate mode.
- Full access: high-trust mode.

Adapter mapping:

- Claude:
  - `default` -> `permissionMode: "default"`
  - `auto` -> `permissionMode: "auto"`
  - `full` -> `permissionMode: "bypassPermissions"` and `allowDangerouslySkipPermissions: true`
- Codex:
  - `default` -> `approvalPolicy: "on-request"` with workspace-write sandbox.
  - `auto` -> `approvalPolicy: "on-failure"` with workspace-write sandbox.
  - `full` -> `approvalPolicy: "never"` with danger-full-access sandbox.

When changing permission UI, verify both the visual state and the parameters sent to the selected adapter.

## Worktree Behavior

`resolveAgentWorkdir` is called before the adapter runs:

- `runMode: "local"` uses the selected project directory directly.
- `runMode: "worktree"` creates a detached git worktree from the selected branch.

Provider worktree paths:

- Claude: `<project>/.claude/worktrees/<3-5-word-random-slug>`
- Codex: `~/.codex/worktrees/<4-hex-hash>/<project-name>`

Branch selection is linked to worktree creation. `branchMode: "clean"` uses the selected commit or branch as-is. `branchMode: "working"` applies the current working tree diff and copies untracked files into the created worktree.

## Session Discovery And Parsing

The sidebar lists local Codex and Claude sessions. List scanning should be cheap: discover metadata first, then lazily parse transcript details only when a session is opened.

Important rules:

- Deduplicate sessions by `provider + id`; Codex may have multiple rollout or sub-agent JSONL files with the same `session_meta.id`.
- When multiple files match one session id, load transcript content from the newest mtime file.
- Merge app-owned state from `session-state-store.ts` after scanning.
- Sort pinned sessions first, then updated sessions by `updatedAt` descending.
- Limit initial sidebar display and expose expand/collapse controls inline with the session list.
- Avoid visible scrollbars; preserve scroll behavior with hidden scrollbar styling.

## Unified Transcript Model

Use `SessionTranscript -> SessionTurn -> SessionItem` from `src/shared/agent.ts`.

One session can contain multiple user queries. Each query maps to one turn:

- `userText`: the user query.
- `items`: reasoning, tool calls, command output, file changes, sub-agent events, system/status items.
- `finalAnswer`: final assistant text.
- `startedAt`, `completedAt`, `status`.

Completed turns should default to a compact Codex-like view:

- Show user query and final assistant answer.
- Collapse intermediate tool/reasoning items unless explicitly expanded.
- For pure text replies, do not render a fake folded thinking or execution section.
- Filter standalone noise such as `Warning: apply_patch was requested via exec_command...`; it should not become a user-visible turn.
- Assistant replies only need copy/time controls in the current UX.
- Do not show speaker labels such as `你`, `Codex`, or `Claude` on normal message bubbles.

Opening a session should position at the latest message. When the user scrolls away from the latest message, show a small jump-to-latest button above the composer.

## Session State

App-owned state supports:

- Pinned sessions with a separate pinned group label and pin icon.
- Unread sessions with a blue dot.
- Running sessions with a spinner.
- Archived sessions.
- Custom session names.

State changes go through `sessions:update-state`. Keep state-machine transitions explicit:

- New foreground chunks for an open session clear unread.
- Chunks for a background session can mark it unread/running.
- Done/error clears running.
- Pin/unpin only affects `pinnedAt`.

When implementing rename, prefer upstream-compatible metadata if the provider exposes a real title field. If not, store the app name override in `session-state-store.ts` and do not mutate opaque upstream history files casually.

## Composer And Menus

The composer has two contexts:

- New chat: show project, run mode, environment, branch, permission, provider/model controls.
- Existing chat: keep the context minimal and do not force project/run-mode/branch selection again unless a feature explicitly needs it.

Menu behavior should match Codex:

- Clicking outside any open project, run mode, branch, permission, or model menu closes it.
- Menus are compact floating panels with subtle shadow, small radius, and no large cards.
- Branch menu supports search across local and origin branches.
- Branch menu supports clean branch selection and current working-tree state selection as distinct states.
- Project changes refresh the branch list.
- Run mode menu only exposes local processing and new worktree; remove unsupported cloud/quota entries.
- Model menu first chooses provider (`Codex` or `Claude`), then provider-specific model, speed, and effort options.

## Settings

Settings should use the Codex settings layout:

- Left navigation list with sections.
- `Environment` supports multiple Claude and Codex launch profiles. Each profile has enabled state, command, args, model, effort, and its own enabled environment variables.
- `Keyboard Shortcuts` supports search, editing bindings, clearing bindings, and applying shortcuts in the app.

Shortcut changes must be persisted through `settings:update`; renderer-only changes are not enough.

## UI Fidelity Rules

The app has repeatedly been tuned against Codex screenshots. Preserve these rules unless a newer screenshot contradicts them:

- Use native macOS traffic-light controls; do not draw custom close/minimize/fullscreen buttons.
- Sidebar and details panes should not show visible scrollbars.
- Sidebar width is user-resizable with min/max constraints.
- The settings button must not overlap the session list.
- Text should feel compact and solid, not enlarged or washed out.
- Ellipsis buttons should only get a circular background on hover/open, not at rest.
- Info/right panel is hidden by default and toggled by the info button.
- Popovers close when clicking elsewhere.
- User and assistant messages should match Codex spacing and typography, including skill chips for `[$name](/path)` references.

## Development Practice

- Keep changes scoped. The app has many linked UI states; avoid broad rewrites for narrow fixes.
- For every completed issue, commit the relevant changes.
- For manual file edits, use the repository-required patch workflow.
- Before committing code changes, run `npm run typecheck`. For renderer or build pipeline changes, also run `npm run build`.
- For docs-only changes, `git diff --check` is usually enough.
