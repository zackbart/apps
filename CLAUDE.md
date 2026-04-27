# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates.

## Project Structure

Three independent packages — no monorepo workspace, each has its own `package.json`:

```
eater/
├── api/       ← Hono backend (Bun) — all server logic
├── web/       ← TanStack Start frontend — UI only, calls API via fetch
├── ios/       ← Native SwiftUI iOS app — reads Firestore directly, calls API for meal analysis
└── firestore.rules
```

## Commands

### API (`api/`)
```bash
cd api && bun install
bun dev              # Dev server with --watch on port 3001
bun start            # Production server (bun src/index.ts)
npx tsc --noEmit     # Type-check
```

### Web (`web/`)
```bash
cd web && bun install
bun dev              # Vite dev server on port 3000
bun run build        # Production build → dist/
bun start            # Production server (node dist/server/server.js)
npx tsc --noEmit     # Type-check
bun test             # Run tests (vitest)
```

### iOS (`ios/eater/`)
```bash
xcodebuild -scheme eater -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```
SPM dependencies managed in Xcode. See `ios/SETUP.md` for full setup.

## Architecture

### Auth — Firebase ID Tokens Everywhere
Both web and iOS authenticate via `Authorization: Bearer <firebase-id-token>`. No session cookies. The API's auth middleware (`api/src/middleware/auth.ts`) verifies tokens using Firebase Admin SDK and sets `userId` on the Hono context (`c.get('userId')`). The web client gets tokens from `getAuth().currentUser.getIdToken()` via the wrapper in `web/src/lib/api.ts`.

### API (Hono + Bun)
Routes in `api/src/routes/`, each exported as a Hono sub-app and mounted in `api/src/index.ts`. The `/health`, `/.well-known/oauth-*`, `/authorize`, `/token`, `/register`, `/revoke`, and `/oauth/*` endpoints are unauthenticated; `/mcp` uses OAuth bearer tokens; everything else requires a Firebase ID token.

### MCP server + Claude connector
The Eater app is a Claude.ai custom connector. `/mcp` exposes a Streamable HTTP MCP server with read-only tools (today summary, meals, daily summaries, profile, burns) — see `api/src/mcp/`. Authentication uses OAuth 2.1 with dynamic client registration; the actual user identity comes from Firebase Google sign-in on the consent page at `web /oauth/consent`. The OAuth provider lives in `api/src/oauth/`, with collections `oauthClients` (DCR), `oauthAuthRequests` (in-flight), `oauthCodes` (one-shot), and `oauthTokens` (hashed access + refresh, 1h / 30d TTL). Tools are added in `api/src/mcp/server.ts`; per-request user scoping is done by passing `{userId, tz}` from the bearer middleware into a fresh `McpServer` instance.

**OAuth security posture:**
- **DCR is open by design.** Claude.ai connectors must self-register. The per-user authorization boundary is the consent page (Firebase Google sign-in + redirect-uri host display so users can spot a spoofed `client_name`), not registration gating. Each Google sign-in maps to a different `userId`, so multi-user is fully supported.
- **Refresh-token family revocation.** Replaying a revoked refresh token revokes every live token for that `(clientId, userId)` pair (RFC 6819 §5.2.2.3). Per-user, so revoking user A's family never affects user B. The rare legitimate-retry case forces re-auth — the right tradeoff for an MCP connector with one active session per user.
- **Rate limiting is global.** `@hono/mcp` ships a single shared bucket (50 req / 15 min) for `/authorize`, `/token`, `/register`, `/revoke`. One abusive caller can DoS all users' OAuth flows; if that becomes a real signal, front the API with Cloudflare/Railway IP-based limits.
- **Expired-doc cleanup is app-level.** `oauthAuthRequests` and `oauthCodes` are swept opportunistically by a fire-and-forget query inside `createAuthRequest` / `issueAuthCode` (see `backgroundSweep` in `store.ts`). Native Firestore TTL would be cleaner but requires the Blaze plan; the app-level sweep keeps storage bounded on Spark.

Key route files:
- `meals.ts` — `POST /meals/analyze` (Anthropic API call), `GET /meals`, `GET /meals/today`
- `burns.ts` — `GET /burns`, `GET /burns/today`
- `steps.ts` — `GET/POST /settings/steps`
- `strava.ts` — OAuth flow + activity sync with `performSync()` shared helper
- `connections.ts` — List/disconnect providers
- `POST /api/analyze-meal` — iOS backward-compat alias (in index.ts), delegates to `analyzeMealHandler`

### Web (TanStack Start)
Authenticated routes are **client-rendered only** (no SSR loaders for auth pages). The `_authenticated.tsx` layout uses `onAuthStateChanged` to gate access client-side. Route components fetch data in `useEffect` via `api.get()`/`api.post()` from `web/src/lib/api.ts`.

Path alias: `#/*` maps to `./src/*` (configured in `tsconfig.json` and `package.json` imports). The route tree at `web/src/routeTree.gen.ts` is auto-generated — do not edit manually.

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
- `API_BASE_URL` — public API origin, used as the OAuth issuer (e.g. `https://api.eater.app`)
- `WEB_BASE_URL` — public web origin, where the API redirects users for OAuth consent (e.g. `https://app.eater.app`)

### Web (`web/`)
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`
- `VITE_API_BASE_URL` — API server URL (e.g. `http://localhost:3001`)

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

Read the `ethos/` directory for the project's vision, principles, personas,
and non-goals. Consult these before making architectural or UX decisions.

## Deployment

Two Railway services, each with their own `railway.json`:
- `api/` — Bun server (`bun src/index.ts`), healthcheck at `/health`
- `web/` — Node.js server (`node dist/server/server.js`), healthcheck at `/`
