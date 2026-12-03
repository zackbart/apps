# Eater Worker

This is the only active Eater backend. It runs on Cloudflare Workers and uses D1 for all application data.

## Platform

- Hono handles HTTP routes and middleware.
- D1 stores users, settings, meals, Health sync data, budgets, and channel state.
- Cloudflare AI Gateway runs the configured meal-analysis model.
- Firebase is used only to verify user identity. The Worker does not use Firestore.
- Photon webhooks support the optional iMessage channel.

## Local development

```bash
npm install
npm run db:migrate:local
npm test
npm run typecheck
npm run dev
```

Copy `.dev.vars.example` to `.dev.vars` for local-only values. `DEV_AUTH_USER_ID` can enable the documented local auth bypass. Never deploy local auth values.

## Cloudflare configuration

`wrangler.jsonc` defines:

- the `DB` D1 binding;
- the `AI` binding;
- the Firebase project ID used for token verification;
- the default timezone;
- Luna for initial meal analysis and Terra for clarification.

The production D1 database retains its original `eater-preview` resource name.
Its schema and seed data are fully defined by `migrations/`; do not make schema
changes only against the live database.

Photon deployments also require the relevant signing, sender, and bridge secrets. Store secrets with Wrangler. Do not commit them.

## Routes

- `/meals/*` — meal drafts, clarification, edits, and history.
- `/health/sync` — selected Apple Health values sent by the iOS app.
- `/settings`, `/profile`, `/budget/today`, and `/daily-summaries` — account and daily plan data.
- `/webhooks/photon/*` — signed Photon channel traffic.
- `/health` — unauthenticated service health check.

All routes except the health check and signed Photon webhooks require a Firebase ID token. Authenticated D1 queries use the verified Firebase UID.

## Deployment

```bash
npm run db:migrate:remote
npm run deploy
npm run smoke:production
```

Apply migrations before deploying code that depends on them. The deployed Worker is `eater` at `https://eater.onemany.workers.dev`.
The smoke test is read-only. Set `EATER_ID_TOKEN` to include authenticated
profile, settings, meal, Health, and budget reads.
