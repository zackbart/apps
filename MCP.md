# MCP servers for this project

Source of truth. Servers below are mirrored into `.mcp.json` (Claude Code),
`opencode.json` (opencode), and `.codex/config.toml` (Codex). Auth is handled
per tool — **no tokens or secrets live in this file.**

```yaml
servers:
  railway:
    transport: http
    url: https://mcp.railway.com
  firebase:
    transport: stdio
    command: npx
    args: ["-y", "firebase-tools@latest", "experimental:mcp", "--project", "eater-748cb"]
```

## Notes

- **railway** (remote): each tool authenticates with its own OAuth — no token
  stored here.
  - Claude Code: run `/mcp` and complete the browser OAuth.
  - opencode: prompts automatically on first use (Dynamic Client Registration).
  - Codex: run `codex mcp login railway`.
- **firebase** (local stdio): uses your machine-wide `firebase login` session
  (shared Google account), pinned to the `eater-748cb` project via `--project`.
  Run `npx -y firebase-tools@latest login` once if not already authenticated.
  No per-tool OAuth needed.
