# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates.

## Project Structure

```
eater/
├── api/       ← Hono backend (Bun) — all server logic
├── web/       ← TanStack Start frontend — UI only
├── ios/       ← Native SwiftUI iOS app
└── firestore.rules
```

## Commands

### API (`api/`)
```bash
cd api && bun install
bun dev              # Dev server with --watch on port 3001
bun start            # Production server
```

### Web (`web/`)
```bash
cd web && bun install
bun dev              # Vite dev server on port 3000
bun run build        # Production build → dist/
bun start            # Production server (node dist/server/server.js)
```

## Architecture

### API (Hono + Bun)
Lightweight REST API at `api/src/`. Routes in `api/src/routes/`, auth middleware in `api/src/middleware/auth.ts`. All Firestore operations, Anthropic API calls, and Strava integration live here.

**Auth:** Firebase ID tokens via `Authorization: Bearer` header. The auth middleware verifies tokens using Firebase Admin SDK and sets `userId` on the Hono context. No session cookies — both web and iOS use the same token-based auth.

**Routes:**
- `POST /meals/analyze` — Anthropic vision API + Firestore write
- `GET /meals` — All meals for user
- `GET /meals/today` — Today's macro totals (4AM day boundary)
- `GET /burns` — All burns for user
- `GET /burns/today` — Today's burn totals (baseline from steps + activity)
- `GET /settings/steps` — Daily steps setting
- `POST /settings/steps` — Update daily steps
- `POST /strava/auth-url` — Generate Strava OAuth URL
- `POST /strava/callback` — Exchange Strava OAuth code
- `POST /strava/sync` — Sync Strava activities
- `POST /strava/auto-sync` — Auto-sync if stale (>1 hour)
- `GET /connections` — List connections
- `POST /connections/:provider/disconnect` — Disconnect provider
- `POST /api/analyze-meal` — iOS backward-compat alias

### Web (TanStack Start)
Client-side SPA for authenticated routes. Routes in `web/src/routes/`, components in `web/src/components/`. Calls the API via `web/src/lib/api.ts` (fetch wrapper with Firebase ID token). Firebase client SDK handles auth (Google sign-in). The `_authenticated` layout uses client-side Firebase auth state.

### iOS (SwiftUI)
Native app using Firebase iOS SDK for auth and direct Firestore reads. Calls `POST /meals/analyze` on the API for meal analysis. HealthKit + Strava integration built in. See `ios/SETUP.md`.

## Database

Firestore collections: `meals`, `burns`, `connections`, `user_settings`. All scoped by `userId`. Security rules in `firestore.rules`.

## Environment Variables

### API (`api/`)
- `ANTHROPIC_API_KEY` (required)
- `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID`
- `TIMEZONE` — IANA timezone, defaults to `UTC`
- `SESSION_SECRET` — Used for Strava OAuth state signing
- `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`
- `PORT` — defaults to `3001`

### Web (`web/`)
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`
- `VITE_API_BASE_URL` — API server URL (e.g. `http://localhost:3001`)

## Deployment

Two Railway services, each with their own `railway.json`:
- `api/` — Bun server (`bun src/index.ts`)
- `web/` — Node.js server (`node dist/server/server.js`)
