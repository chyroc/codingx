# CodingX

Electron desktop chat client for local coding agents.

## What is wired

- Claude: streams through `@anthropic-ai/claude-agent-sdk` and uses the Claude Code preset system prompt.
- Codex: launches `codex app-server --listen stdio://` and talks to it with JSON-RPC-style JSONL messages.
- UI: React renderer with a macOS-style split layout, translucent surfaces, compact controls, and provider-aware status.

## Run

```bash
npm install
npm run dev
```

Claude requires `ANTHROPIC_API_KEY` or another supported Claude Agent SDK authentication mode. Codex requires the bundled `@openai/codex` package to be installed and authenticated in the normal Codex CLI way.

## Scripts

```bash
npm run typecheck
npm run build
```

## Notes

The Codex adapter intentionally uses the app-server protocol directly instead of only wrapping the high-level SDK. It currently runs Codex turns with `approvalPolicy: "never"`; a production client should add first-class approval response controls before enabling broader write or command permissions.
