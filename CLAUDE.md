# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates.

## Project Structure

Four independent packages — no monorepo workspace, each has its own `package.json`:

```
eater/
├── api/       ← Hono backend (Node) — web/iOS-facing API. Firebase ID token auth.
├── mcp/       ← Express MCP server (Node) — Claude.ai connector. OAuth 2.1 + Firestore reads.
├── web/       ← TanStack Start (Node) — OAuth consent page for the Claude.ai MCP connector + a minimal root stub. User-facing app archived under web/_archive/ (now native on iOS)
├── ios/       ← Native SwiftUI iOS app — reads Firestore directly, calls API for meal analysis
└── firestore.rules
```

All three JS services run on Node 22 (Railway). Bun is not used anywhere — it was removed because Linux Bun + Hono had a `new Response(body, { status: undefined })` → status-0 RangeError that crashed the api container on every uncaught path, and Bun on Railway also couldn't reach Firestore over gRPC reliably. Node sidesteps both.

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

### Web (`web/`)
```bash
cd web && npm install
npm run dev          # Vite dev server on port 3000
npm run build        # Production build → dist/
npm start            # Production server (node dist/server/server.js)
npx tsc --noEmit     # Type-check
npm test             # Run tests (vitest)
```

### iOS (`ios/eater/`)
```bash
xcodebuild -scheme eater -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```
SPM dependencies managed in Xcode. See `ios/SETUP.md` for full setup.

## Architecture

### Auth — two parallel paths
- **Web + iOS** authenticate to `api/` with `Authorization: Bearer <firebase-id-token>`. No session cookies. The API's auth middleware (`api/src/middleware/auth.ts`) verifies tokens via Firebase Admin SDK and sets `userId` on the Hono context (`c.get('userId')`). The web client gets tokens from `getAuth().currentUser.getIdToken()` via the wrapper in `web/src/lib/api.ts`.
- **AI agents (Claude.ai connectors)** authenticate to `mcp/` with OAuth 2.1 access tokens. The MCP service runs its own OAuth provider (DCR + auth code + PKCE + refresh family revocation). User identity is established on the consent page (`web/src/routes/oauth/consent.tsx`) via Firebase Google sign-in; the consent page POSTs the Firebase ID token + auth-request id back to `mcp/oauth/approve`.

### API (Hono + Node)
Routes in `api/src/routes/`, each exported as a Hono sub-app and mounted in `api/src/index.ts`. The `/health` endpoint is unauthenticated; everything else requires a valid Firebase ID token. The API does not know about MCP or OAuth — those are entirely the MCP service's concern.

Key route files:
- `meals.ts` — `POST /meals/analyze` (Anthropic API call), `GET /meals`, `GET /meals/today`
- `burns.ts` — `GET /burns`, `GET /burns/today`
- `steps.ts` — `GET/POST /settings/steps`
- `strava.ts` — OAuth flow + activity sync with `performSync()` shared helper
- `connections.ts` — List/disconnect providers
- `POST /api/analyze-meal` — iOS backward-compat alias (in index.ts), delegates to `analyzeMealHandler`

### MCP (Express + Node + @modelcontextprotocol/sdk)
MCP server for AI agents. Mounts on `eater-mcp.zackbart.com`. The 8 tools live in `mcp/src/mcp/tools.ts`; they access Firestore directly via `firebase-admin` (Admin SDK, so they bypass `firestore.rules` — every tool scopes itself to the bearer's `userId`). The surface is split by OAuth scope (`read` vs `write`):
- **Read** (scope `read`): `get_today_summary`, `list_meals`, `list_daily_summaries`, `get_profile`, `list_planned_workouts`
- **Write** (scope `write`): `plan_workout` / `complete_planned_workout` / `cancel_planned_workout` — manage self-authored workout intentions in `planned_workouts`. Mirrors the iOS `PlannedWorkoutService`; owner-scoped (mutations verify `userId` before writing). Past/completed workouts are NOT writable — they come from Health/Strava via `burns`.

Write tools are gated by **conditional registration** in `mcp/src/mcp/server.ts`: a token without the `write` scope never has them registered, so it cannot invoke them at all (`createMcpServer` receives the token's `scopes` from `index.ts` → `auth.scopes`). `SUPPORTED_SCOPES` (`provider.ts`) is the single source of truth, advertised via `scopesSupported` in `router.ts`. The consent page (`web/.../oauth/consent.tsx`) renders one honest line per granted scope (`scopeLabel`).

Transport is `StreamableHTTPServerTransport` (stateless: fresh server + transport per request, scoped to the bearer's `userId`). OAuth surface in `mcp/src/oauth/`:
- `store.ts` — Firestore-backed `oauthClients`/`oauthAuthRequests`/`oauthCodes`/`oauthTokens` with opportunistic TTL sweep (Spark plan has no native Firestore TTL).
- `provider.ts` — `OAuthServerProvider` impl for the SDK; refresh-token replay triggers RFC 6819 §5.2.2.3 family revocation.
- `router.ts` — Express `mcpAuthRouter` mount (`/.well-known/oauth-*`, `/authorize`, `/token`, `/register`, `/revoke`) + the consent-page-facing endpoints (`/oauth/auth-request/:id`, `/oauth/approve`, `/oauth/deny`).

**OAuth security posture:**
- DCR is open by design. Claude.ai connectors must self-register; the per-user authorization boundary is the consent page (Google sign-in + redirect-uri host display so users can spot a spoofed `client_name`).
- Scope separation: `read` = all nutrition/activity history; `write` = managing planned workouts. The consent page discloses each granted scope on its own line, so "read-only" tokens are honestly read-only. Default grant is both; a client may request a `read`-only subset.
- Refresh-token family revocation: replaying a revoked refresh token revokes every live token for that `(clientId, userId)` pair. Per-user, so revoking user A's family never affects user B.
- Rate limiting is whatever the SDK ships. If abuse becomes a real signal, front the service with Cloudflare/Railway IP-based limits.

### Web (TanStack Start)
**The user-facing web app has been deprecated** — meal/macro tracking now lives in the native iOS app. The web service runs only two live routes: `oauth/consent.tsx` (the consent page the MCP connector redirects to at `${WEB_BASE_URL}/oauth/consent`) and a minimal `/` index stub (so the Railway healthcheck at `/` returns 200). Everything else — `login`, the `_authenticated` layout + its routes (today/history/profile/challenges), and their app-only components/libs (`lib/api.ts`, `db/schema.ts`, etc.) — has been moved to **`web/_archive/`**, which is excluded from typecheck (`tsconfig.json`) and the test run (`vite.config.ts`) and is not part of the build graph. It's a frozen snapshot, not live code; restore from there (or git history) if the web UI is ever revived.

Still live in `src/`: `__root.tsx`, `router.tsx`, `db/index.ts` (Firebase init), `styles.css`, `components/ui/button.tsx` + `card.tsx`, `lib/utils.ts`. Path alias: `#/*` maps to `./src/*` (configured in `tsconfig.json` and `package.json` imports). The route tree at `web/src/routeTree.gen.ts` is auto-generated — do not edit manually.

### iOS (SwiftUI)
Uses Firebase iOS SDK for auth and **direct Firestore reads** (not through the API). Only calls the API for meal analysis (`POST /meals/analyze`). Services are `@Observable @MainActor` classes injected via SwiftUI `.environment()`. Firestore listeners use `nonisolated(unsafe)` for `deinit` cleanup. Config values (API URL, Strava creds) come from xcconfig → Info.plist → `Config.swift`.

## Key Business Logic

**Day boundary:** Days run midnight to midnight in the user's local timezone. The API accepts an `X-Timezone` header from clients (falls back to `TIMEZONE` env var). Query boundaries are UTC ISO strings for correct cross-timezone string comparison. Implemented in `api/src/lib/day-boundary.ts` (server), `ios/eater/eater/Utilities/DayBoundary.swift` (iOS), and `web/src/routes/_authenticated/history.tsx` (web `logicalDay()` function).

**Calorie budget:** `baselineCalories = round(1500 + dailySteps × 0.035)`. Stored in `user_settings/{userId}` as `dailySteps` + `dailyStepCalories`. Total budget = baseline + activity burns from Strava/HealthKit.

**Strava OAuth CSRF:** Uses HMAC-signed state parameter (`api/src/routes/strava.ts`) instead of session cookies. State contains `userId:timestamp:signature`, verified with `SESSION_SECRET`.

**Meal analysis:** Sends image (base64) + description to Claude Sonnet 4.6 with a nutritionist system prompt. Response is JSON: `{ name, calories, protein_g, carbs_g, fat_g, confidence, portion_notes }`. Saved to Firestore with camelCase field names (`proteinG`, `carbsG`, `fatG`).

## Database

Firestore collections, all scoped by `userId` field:
- `meals` — `userId`, `name`, `description`, `calories`, `proteinG`, `carbsG`, `fatG`, `confidence`, `portionNotes`, `createdAt` (ISO 8601 UTC string)
- `burns` — `userId`, `source` (`'strava' | 'api' | 'healthkit'`), `activityName`, `calories`, `durationMinutes`, `createdAt`, `externalId`
- `connections` — `userId`, `provider`, `accessToken`, `refreshToken`, `expiresAt`, `athleteId`, `lastSyncedAt`
- `user_settings` — doc ID is `userId`, fields: `dailySteps`, `dailyStepCalories`
- `oauthClients`, `oauthAuthRequests`, `oauthCodes`, `oauthTokens` — owned by `mcp/`. Server-only via Admin SDK; clients never read these.

All `createdAt` values are ISO 8601 UTC strings (not Firestore Timestamps), enabling lexicographic range queries for the day boundary.

## Design System

See `DESIGN-GUIDELINES.md` in the project root — the shared design system for web and iOS. Always reference this when making visual/styling changes to either platform. It defines the color palette (earthy greens, macro nutrient colors), typography (Nunito), spacing, component patterns, and animation guidelines.

## Environment Variables

### API (`api/`)
- `ANTHROPIC_API_KEY` (required)
- `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` (one required)
- `TIMEZONE` — IANA timezone for day boundaries, defaults to `UTC`
- `SESSION_SECRET` — min 32 chars, used for Strava OAuth state HMAC signing
- `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`
- `PORT` — defaults to `3001`

### MCP (`mcp/`)
- `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` (one required)
- `MCP_BASE_URL` — public origin, used as the OAuth issuer (e.g. `https://eater-mcp.zackbart.com`)
- `WEB_BASE_URL` — public web origin, where users are redirected for the consent screen (e.g. `https://app.eater.app`)
- `TIMEZONE` — IANA timezone fallback when a request omits `X-Timezone`
- `PORT` — defaults to `3002`

### Web (`web/`)
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`
- `VITE_API_BASE_URL` — API server URL (e.g. `http://localhost:3001`)
- `VITE_MCP_BASE_URL` — MCP server URL, where the consent page POSTs (e.g. `http://localhost:3002`)

## Skills

Project-level skills in `.agents/skills/` — always invoke when working in a skill's domain.

| Domain | Skill | When |
|--------|-------|------|
| Hono backend | `hono` | Routes, middleware, validation, testing |
| TanStack Start | `tanstack-start` | Frontend pages, loaders, server functions |
| TanStack Router | `tanstack-router` | Route definitions, search params, navigation |
| Firebase general | `firebase-basics` | Firebase platform setup and config |
| Firebase Auth | `firebase-auth-basics` | Auth flows, tokens, ID token verification |
| Firestore | `firebase-firestore-standard` | Collections, queries, security rules |
| SwiftUI | `swiftui-expert-skill` | iOS app views, state management, patterns |
| App Store Connect | `asc-cli-usage` | ASC CLI for builds, submissions, metadata |

Global skills (available in all projects): `use-railway`, `sentry-fix-issues`, `deslop`, `code-review-excellence`, `defuddle`, `agent-browser`, `ui-design-ethos`, `emil-design-eng`.

## Project Ethos

Read `ethos.md` for the project's purpose, scope, personas, principles,
and non-goals. Consult it before making architectural or UX decisions.

## Deployment

Three Railway services, each with their own `railway.json`. All run Node 22 (Railpack-detected) and follow the same `tsc → node dist/index.js` pattern (web uses Vite for build):
- `api/` — Node server (`node dist/index.js`), healthcheck at `/health`. Public origin `eater-api.zackbart.com`.
- `mcp/` — Node server (`node dist/index.js`), healthcheck at `/health`. Public origin `eater-mcp.zackbart.com`.
- `web/` — Node server (`node dist/server/server.js`), healthcheck at `/`. Public origin `eater.zackbart.com`. Now serves only the MCP OAuth consent page (`/oauth/consent`) + a root stub at `/`; the user-facing app is archived (see Web section).
