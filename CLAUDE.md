# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates.

## Project Structure

Three independent packages — no monorepo workspace, each has its own `package.json`:

```
eater/
├── api/       ← Hono backend (Node) — iOS-facing API. Firebase ID token auth.
├── mcp/       ← Express MCP server (Node) — Claude.ai connector. OAuth 2.1 + the OAuth consent page + Firestore reads.
├── ios/       ← Native SwiftUI iOS app — reads Firestore directly, calls API for meal analysis, meal mutations, crews, and challenges
└── firestore.rules
```

> **Note:** the `web/` service (TanStack Start) has been **retired**. iOS is the only app front-end, and the consent page — `web/`'s only remaining live route — now lives inside `mcp/` (`mcp/src/oauth/consent-page.ts`, served at `GET /oauth/consent`, same-origin with the OAuth endpoints it calls). The old web app, including its `_archive/` snapshot, remains in git history if it ever needs reviving.

Both JS services run on Node 22 (Railway). Bun is not used anywhere — it was removed because Linux Bun + Hono had a `new Response(body, { status: undefined })` → status-0 RangeError that crashed the api container on every uncaught path, and Bun on Railway also couldn't reach Firestore over gRPC reliably. Node sidesteps both.

## Commands

### API (`api/`)
```bash
cd api && npm install
npm run dev          # tsx watch on port 3001
npm run build        # tsc → dist/
npm start            # node dist/index.js
npm run typecheck    # tsc --noEmit
```

### MCP (`mcp/`)
```bash
cd mcp && npm install
npm run dev          # tsx watch on port 3002
npm run build        # tsc → dist/
npm start            # node dist/index.js
npm run typecheck    # tsc --noEmit
```

### iOS (`ios/eater/`)
```bash
xcodebuild -scheme 'eater (Debug)' -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```
The shared schemes are **`eater (Debug)`** and **`eater (Release)`** (quote them — the names contain a space); there is no plain `eater` scheme. SPM dependencies managed in Xcode. See `ios/SETUP.md` for full setup.

## Architecture

### Auth — two parallel paths
- **iOS** authenticates to `api/` with `Authorization: Bearer <firebase-id-token>`. No session cookies. The API's auth middleware (`api/src/middleware/auth.ts`) verifies tokens via Firebase Admin SDK and sets `userId` on the Hono context (`c.get('userId')`). iOS gets tokens from the Firebase iOS SDK.
- **AI agents (Claude.ai connectors)** authenticate to `mcp/` with OAuth 2.1 access tokens. The MCP service runs its own OAuth provider (DCR + auth code + PKCE + refresh family revocation). User identity is established on the consent page (`mcp/src/oauth/consent-page.ts`, served at `GET /oauth/consent`) via Firebase Google sign-in; the consent page POSTs the Firebase ID token + auth-request id back to `mcp/oauth/approve`. The consent page is served same-origin with those endpoints, so its `fetch`es use relative URLs.

### API (Hono + Node)
Routes in `api/src/routes/`, each exported as a Hono sub-app and mounted in `api/src/index.ts`. The `/health` endpoint is unauthenticated; everything else requires a valid Firebase ID token. The API does not know about MCP or OAuth — those are entirely the MCP service's concern.

Key route files (all mounted in `index.ts`):
- `meals.ts` — `POST /meals/analyze` (Anthropic API call), `POST /meals/confirm`, `POST /meals/relog/:id`, `POST /meals/:id/edit`, `DELETE /meals/:id`, `GET /meals`, `GET /meals/today`
- `burns.ts` — `GET /burns`, `GET /burns/today`
- `steps.ts` — `GET/POST /settings/steps`
- `profile.ts` — `/profile`
- `daily-summaries.ts` — `/daily-summaries`
- `challenges.ts` — `/challenges`
- `crews.ts` — `/crews`
- iOS backward-compat aliases in index.ts: `POST /api/analyze-meal` → `analyzeMealHandler`, `POST /api/confirm-meal` → `confirmMealHandler`

### MCP (Express + Node + @modelcontextprotocol/sdk)
MCP server for AI agents. Mounts on `eater-mcp.zackbart.com`. The 9 tools live in `mcp/src/mcp/tools.ts`; they access Firestore directly via `firebase-admin` (Admin SDK, so they bypass `firestore.rules` — every tool scopes itself to the bearer's `userId`). The surface is conceptually split read/write:
- **Read**: `get_today_summary`, `list_meals`, `list_daily_summaries`, `get_profile`, `list_planned_workouts`
- **Write**: `plan_workout` / `complete_planned_workout` / `skip_planned_workout` / `cancel_planned_workout` — manage self-authored workout intentions in `planned_workouts`. Mirrors the iOS `PlannedWorkoutService`; owner-scoped (mutations verify `userId` before writing). Past/completed workouts are NOT writable — they come from Apple Health via `burns`.

**All 9 tools are always registered.** `createMcpServer` (`mcp/src/mcp/server.ts`) hardcodes `canWrite = true` — Eater is a single-user personal tool, and the old write-scope registration gate added friction without value, so every authenticated token gets the full surface (the token's `scopes` are still passed in via `ToolCtx` but no longer gate registration). The `read`/`write` split still lives at the OAuth layer for honest disclosure: `SUPPORTED_SCOPES` (`provider.ts`) is the source of truth, advertised via `scopesSupported` in `router.ts`, granted on the consent page, and rendered one honest line per granted scope by `scopeLabel` (`consent-page.ts`).

Transport is `StreamableHTTPServerTransport` (stateless: fresh server + transport per request, scoped to the bearer's `userId`). OAuth surface in `mcp/src/oauth/`:
- `store.ts` — Firestore-backed `oauthClients`/`oauthAuthRequests`/`oauthCodes`/`oauthTokens` with opportunistic TTL sweep (Spark plan has no native Firestore TTL).
- `provider.ts` — `OAuthServerProvider` impl for the SDK; refresh-token replay triggers RFC 6819 §5.2.2.3 family revocation.
- `router.ts` — Express `mcpAuthRouter` mount (`/.well-known/oauth-*`, `/authorize`, `/token`, `/register`, `/revoke`) + the consent page (`GET /oauth/consent`) and its facing endpoints (`/oauth/auth-request/:id`, `/oauth/approve`, `/oauth/deny`).
- `consent-page.ts` — the self-contained HTML consent page (Firebase web SDK from the gstatic ESM CDN, inline on-brand CSS). `provider.authorize()` redirects the browser to `/oauth/consent?req=…` (relative, same-origin). The page's origin must be in Firebase Auth's authorized domains for `signInWithPopup`.

**OAuth security posture:**
- DCR is open by design. Claude.ai connectors must self-register; the per-user authorization boundary is the consent page (Google sign-in + redirect-uri host display so users can spot a spoofed `client_name`).
- Scope disclosure: `read` = all nutrition/activity history; `write` = managing planned workouts. The consent page discloses each granted scope on its own line. Default grant is both; a client may request a `read`-only subset. **Caveat:** scopes are disclosed and granted, but tool registration no longer enforces them (see above) — a `read`-only token can still reach the write tools. This is an accepted tradeoff for a single-user app; revisit if Eater ever becomes multi-tenant.
- Refresh-token family revocation: replaying a revoked refresh token revokes every live token for that `(clientId, userId)` pair. Per-user, so revoking user A's family never affects user B.
- Rate limiting is whatever the SDK ships. If abuse becomes a real signal, front the service with Cloudflare/Railway IP-based limits.

### Web — retired
**The standalone `web/` service has been removed.** The user-facing web app was deprecated long ago (meal/macro tracking is native on iOS), and its last live route — the MCP OAuth consent page — was folded into `mcp/` (`consent-page.ts`, served at `GET /oauth/consent`). There is no longer a TanStack Start / Vite service, and `WEB_BASE_URL` is gone. The old web app and its `_archive/` snapshot live in git history if the UI is ever revived.

### iOS (SwiftUI)
Uses Firebase iOS SDK for auth and **direct Firestore reads** for most display data (meals, burns, summaries, settings). It calls the API for meal analysis and mutations (`MealService` → `/meals/analyze`, `/meals/confirm`, `/meals/relog/:id`, `/meals/:id/edit`, delete) and for the social features whose writes/feeds the API owns (`CrewService` → `/crews/*`, `ChallengeService` → `/challenges/*`). Services are `@Observable @MainActor` classes injected via SwiftUI `.environment()`. Firestore listeners use `nonisolated(unsafe)` for `deinit` cleanup. Config values (API URL) come from xcconfig → Info.plist → `Config.swift`.

### Logging (evlog)
Both Node services use the [`evlog`](https://www.npmjs.com/package/evlog) library for structured **wide-event** logging — one event per HTTP request. `initLogger(...)` is called once at the top of each `index.ts` (service/version pulled from Railway's `RAILWAY_SERVICE_NAME` / `RAILWAY_GIT_COMMIT_SHA`, env from `NODE_ENV`). The per-request middleware is mounted early — `evlog({ exclude: ['/health'], redact: true })` — via the framework adapters (`evlog/hono` in `api/`, `evlog/express` in `mcp/`):
- It runs **before** the body-size/JSON-parse step so oversized-body 413s and parse failures still emit a wide event.
- `/health` is excluded so Railway's frequent healthcheck doesn't flood logs; `redact: true` scrubs PII (Authorization/cookies are already stripped by evlog's safe-header filter).
- evlog auto-detects no-TTY (Railway) → compact JSON per request; pretty single lines locally.
- Handlers enrich the request's event via `c.get('log')?.set({...})` (Hono) / the request `log` (Express) — e.g. `meals.ts` attaches AI usage + meal confidence. The API's `app.onError` records throws on the wide event; `EvlogError` carries structured `status`/`why`/`fix`/`link`.

## Key Business Logic

**Day boundary:** Days run midnight to midnight in the user's local timezone. The API accepts an `X-Timezone` header from clients (falls back to `TIMEZONE` env var). Query boundaries are UTC ISO strings for correct cross-timezone string comparison. Implemented in `api/src/lib/day-boundary.ts` and `mcp/src/lib/day-boundary.ts` (servers) and `ios/eater/eater/Utilities/DayBoundary.swift` (iOS).

**Calorie budget:** `budget = basal (BMR) + active energy`, computed in `api/src/lib/calories.ts` (`computeBudget`). Basal is a real BMR derived from body stats when available — Katch-McArdle (`370 + 21.6·LBM`) when body composition is known, else Mifflin-St Jeor — falling back to a flat `FLAT_BMR = 1500` proxy when no body stats exist. Active energy comes from steps and/or Apple Health workout burns, de-duplicated so a day with both steps and a separate workout burn isn't double-counted. The crude legacy `round(1500 + dailySteps × 0.035)` survives only as the `/settings/steps` display contract (`dailyStepCalories`), not as the budget itself. Step settings still live in `user_settings/{userId}` (`dailySteps`, `dailyStepCalories`).

**Meal analysis:** `api/src/routes/meals.ts`. Sends an optional image (base64) + description to Claude with a nutritionist system prompt (the prompt — including the USDA per-100g reference table and gram-based calculation instructions — is built in `api/src/lib/prompts.ts`). Base model is chosen by input: **`claude-sonnet-4-6`** when an image is present, **`claude-haiku-4-5-20251001`** for text-only. The model returns a per-component breakdown, not a single total — JSON shape: `{ name, items: [{ name, quantity, calories, protein_g, carbs_g, fat_g, fiber_g }], confidence, questions: [...], user_provided_values? }`. Totals are summed from `items`.

The accuracy pipeline (added in the calorie-accuracy work — see `docs/calorie-accuracy*.md`):
- **Two-phase / clarification:** analysis can return `questions`; the meal is not saved unless confidence is high. iOS answers, then re-analyzes (`buildClarifyPrompt`) before confirming.
- **Server-side grounding** (`api/src/lib/grounding.ts` + `nutrition-table.ts`): for items confidently matched to the canonical per-100g table with a parseable gram weight, macros are recomputed from grams × canonical values, but only when the model's number diverges beyond a tolerance. Grounds the model's weak per-gram numbers while leaving portion estimation to the model. Skipped when the user supplied explicit values.
- **Confidence** (`api/src/lib/confidence.ts`): the Atwater 4/4/9 macro-calorie guardrail downgrades inconsistent results; when multi-sampling is enabled, confidence is derived from agreement across samples rather than the model's (poorly-calibrated) self-report.
- **Optional levers** (env-gated): `EATER_TIERED_MODEL` escalates image analysis to a stronger model (e.g. `claude-opus-4-8`) on low confidence / open questions; `EATER_MULTISAMPLE_COUNT` draws extra samples on uncertain meals for agreement-based confidence.

Saved to `meals` with camelCase fields (`proteinG`, `carbsG`, `fatG`, `fiberG`) plus the `items` breakdown and `mealType`.

**Eval harness:** `api/evals/` is offline developer tooling that scores the analysis pipeline against fixtures with known ground-truth nutrition (MAE/MAPE/calibration), so prompt/model/threshold changes report as deltas, not vibes. Not a user-facing feature (respects the "no analytics dashboards" non-goal). See `api/evals/README.md`.

## Database

Firestore collections, all scoped by `userId` field:
- `meals` — `userId`, `name`, `description`, `calories`, `proteinG`, `carbsG`, `fatG`, `fiberG`, `confidence`, `portionNotes`, `items` (per-component breakdown), `mealType`, `createdAt` (ISO 8601 UTC string)
- `burns` — `userId`, `source` (`'api' | 'healthkit'`), `activityName`, `calories`, `durationMinutes`, `createdAt`, `externalId`
- `daily_summaries` — doc ID `{userId}_{YYYY-MM-DD}`; per-day rollups (`calories`, `proteinG`, `carbsG`, `fatG`, `fiberG`, `mealCount`) maintained by `FieldValue.increment` as meals are saved/removed
- `planned_workouts` — self-authored workout intentions (status `planned`/`completed`/`skipped`); written by both iOS and the MCP write tools
- `user_settings` — doc ID is `userId`, fields: `dailySteps`, `dailyStepCalories` (plus body stats for BMR)
- `users`, `crews`, `crew_memberships`, `challenges`, `challenge_participants`, `reactions`, `daily_budgets` — social/challenge features (see `crews.ts` / `challenges.ts`)
- `oauthClients`, `oauthAuthRequests`, `oauthCodes`, `oauthTokens` — owned by `mcp/`. Server-only via Admin SDK; clients never read these.

All `createdAt` values are ISO 8601 UTC strings (not Firestore Timestamps), enabling lexicographic range queries for the day boundary.

## Design System

See `DESIGN-GUIDELINES.md` in the project root — the shared design system for iOS and the MCP consent page. Always reference this when making visual/styling changes. It defines the color palette (earthy greens, macro nutrient colors), typography (Nunito), spacing, component patterns, and animation guidelines.

## Environment Variables

### API (`api/`)
- `ANTHROPIC_API_KEY` (required)
- `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` (one required)
- `TIMEZONE` — IANA timezone for day boundaries, defaults to `UTC`
- `PORT` — defaults to `3001`
- `ALLOWED_ORIGINS` — comma-separated CORS allowlist (defaults to localhost dev origins; native iOS sends no origin and is allowed)
- `EATER_TIERED_MODEL` (optional) — stronger model to escalate to on low-confidence image meals (e.g. `claude-opus-4-8`)
- `EATER_MULTISAMPLE_COUNT` (optional) — extra analysis samples to draw on uncertain meals for agreement-based confidence
- Structured logging (`evlog`) reads `RAILWAY_SERVICE_NAME`, `RAILWAY_GIT_COMMIT_SHA`, `NODE_ENV` when present — all auto-injected by Railway, none required locally

### MCP (`mcp/`)
- `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` (one required) — Admin SDK
- `MCP_BASE_URL` — public origin, used as the OAuth issuer and the consent-page origin (e.g. `https://eater-mcp.zackbart.com`)
- `FIREBASE_WEB_API_KEY`, `FIREBASE_WEB_APP_ID` — public Firebase **web** SDK config for the consent page's Google sign-in (not secrets)
- `FIREBASE_WEB_AUTH_DOMAIN` (optional, defaults to `<projectId>.firebaseapp.com`), `FIREBASE_WEB_PROJECT_ID` (optional, defaults to `FIREBASE_PROJECT_ID`)
- `TIMEZONE` — IANA timezone fallback when a request omits `X-Timezone`
- `PORT` — defaults to `3002`

> The consent-page origin (the `MCP_BASE_URL` host) must be added to **Firebase Auth → Settings → Authorized domains** or `signInWithPopup` will be rejected.

## Skills

Project-level skills in `.agents/skills/` — always invoke when working in a skill's domain.

| Domain | Skill | When |
|--------|-------|------|
| Hono backend | `hono` | Routes, middleware, validation, testing |
| Firebase Auth | `firebase-auth-basics` | Auth flows, tokens, ID token verification |
| Firestore | `firebase-firestore-standard` | Collections, queries, security rules |

Global skills (available in all projects): `use-railway`, `sentry-fix-issues`, `deslop`, `code-review-excellence`, `defuddle`, `agent-browser`, `ui-design-ethos`, `emil-design-eng`.

## Project Ethos

Read `ethos.md` for the project's purpose, scope, personas, principles,
and non-goals. Consult it before making architectural or UX decisions.

## Deployment

Two Railway services, each with their own `railway.json`. Both run Node 22 (Railpack-detected) and follow the same `tsc → node dist/index.js` pattern:
- `api/` — Node server (`node dist/index.js`), healthcheck at `/health`. Public origin `eater-api.zackbart.com`.
- `mcp/` — Node server (`node dist/index.js`), healthcheck at `/health`. Public origin `eater-mcp.zackbart.com`. Also serves the OAuth consent page at `/oauth/consent`.

The former `web/` Railway service (`eater.zackbart.com`) is retired: delete the service and retire/repoint its domain. The consent page moved into `mcp/`.
