# Eater

Eater logs meals from a photo or a few words and tracks calories, protein, carbs, fat, fiber, and weight. It installs from `https://eater.onemany.workers.dev` to the Home Screen as a web app. Agents can read and manage the same data through its MCP server.

- `worker/` — the PWA (`web/`) and the Cloudflare Worker that serves it and the API (`server/index.js`), with D1 migrations.
- `photon-bridge/` — optional Node transport for the iMessage channel.
- `deprecated/` — retired code kept for reference, including the UIKit iOS app.

See `AGENTS.md` for development, deployment, and project rules.
