# Eater repository guidance

## Current architecture

Eater is a Home Screen web app (PWA) backed by a Cloudflare Worker. Only these directories contain active software:

- `worker/web/` — the PWA: Preact, built by Vite. `index.html` is the install lander, `app.html` is the app.
- `worker/server/index.js` — the Worker backend: Hono, D1, R2, AI Gateway, Firebase ID-token auth, the MCP server and its OAuth, and Photon webhooks.
- `worker/migrations/` — D1 schema history. All 12 are applied in production.
- `photon-bridge/` — Node 22 iMessage attachment and poll transport.

Everything under `deprecated/`, including the UIKit iOS app, is reference-only. Do not build, test, deploy, or add features there.

`worker/server/index.js` is the production bundle recovered from Cloudflare on 2026-12-05, after the TypeScript source was lost in the move into this repo. Each original module is marked with a `// src/...` comment. Edit it in place for backend changes; it is plain JavaScript with its dependencies inlined.

## Commands

```bash
cd worker
pnpm install
cp .dev.vars.example .dev.vars
pnpm db:migrate:local
pnpm dev          # http://localhost:8787; set localStorage['eater-dev-token'] = 'local-only' to sign in
pnpm typecheck
pnpm build        # always a production build
```

Local meal analysis needs remote Workers AI: `LIVE_AI=1 pnpm exec cf dev --profile seraphim`. It spends AI credits. Logging with explicit items, editing, weights and settings work without it.

## Product rules

- Firebase provides authentication only. D1 stores all application data.
- Every authenticated Worker query must use the verified Firebase UID.
- Days use the user's local midnight boundary. The PWA sends `X-Timezone`.
- Eater tracks calories eaten, protein, carbs, fat, fiber, and weight. There is no calorie budget and no Apple Health integration.
- The PWA must fit short screens such as the iPhone Duo cover screen (about 382×580 in Safari): check layouts at that size as well as a standard phone.

## Editing rules

- Preserve D1 migration history. Add a migration for schema changes.
- Keep API shapes camelCase. Use snake_case only at SQLite and model-output boundaries.
- `worker/web/types.ts` mirrors the API shapes the PWA uses. Keep it in step with the backend.

## Deployment

Production deploys only from `main`. Cloudflare Workers Builds watches `zackbart/apps` on `main` for changes under `eater/worker/`, runs `pnpm typecheck && pnpm build` in `eater/worker`, then applies pending D1 migrations and runs `cf deploy --prebuilt --mode production`. Merging a PR is the deploy. Don't deploy from a branch or a local checkout.

The Worker is `eater` at `https://eater.onemany.workers.dev`, in Seraphim's Cloudflare account (`--profile seraphim` outside `~/Dev/seraphim`). A migration must work with the code already running, because it applies before the new code goes live. If a deploy misbehaves, roll back with `cf workers deployments` and fix forward on `main`.
