# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates. Stack: TanStack Start, Firebase/Firestore, Anthropic API, Tailwind CSS v4.

## Commands

```bash
bun dev            # Start dev server on port 3000
bun run build      # Production build → dist/
bun start          # Production server (bun server.mjs)
bun test           # Run tests (vitest run)
```

## Architecture

**TanStack Start (SSR + file-based routing):** Routes live in `src/routes/` and are auto-discovered by the TanStack router plugin. The generated route tree is at `src/routeTree.gen.ts` (do not edit manually). Server functions use `createServerFn` from `@tanstack/react-start` and live in `src/server-functions/`.

**Auth:** Firebase Auth with Google sign-in. Client-side popup auth, then session cookie via TanStack Start's `useSession`/`updateSession` from `@tanstack/start-server-core`. Protected routes live under `src/routes/_authenticated/`. Auth server functions in `src/server-functions/auth.ts`. All data is scoped per-user via `userId` field on Firestore documents.

**Data flow for meal analysis:**
1. Client calls `analyzeMeal` server function with base64 image + description
2. Server function reads `userId` from session cookie, sends image/text to Claude (`claude-sonnet-4-6`)
3. Response is parsed and saved to Firestore `meals` collection with `userId`
4. Result returned to client for display

**Database:** Firestore `meals` collection with `userId` field for multi-user isolation. Firebase client initialized in `src/db/index.ts`. Meal type defined in `src/db/schema.ts`.

**Production server:** `server.mjs` is a Node.js HTTP server that serves static files from `dist/client/` and forwards other requests to the TanStack Start handler from `dist/server/server.js`. Bun loads `.env` automatically.

## Path Aliases

Both `#/*` and `@/*` map to `./src/*` (configured in tsconfig.json and package.json imports). The codebase uses `#/` by convention.

## Environment Variables

- `ANTHROPIC_API_KEY` (required) — Anthropic API key
- `TIMEZONE` — IANA timezone for day boundaries (e.g. `America/New_York`), defaults to `UTC`
- `FIREBASE_API_KEY` — Firebase API key
- `FIREBASE_AUTH_DOMAIN` — Firebase auth domain
- `FIREBASE_PROJECT_ID` — Firebase project ID
- `FIREBASE_STORAGE_BUCKET` — Firebase storage bucket
- `FIREBASE_MESSAGING_SENDER_ID` — Firebase messaging sender ID
- `FIREBASE_APP_ID` — Firebase app ID
- `SESSION_SECRET` (required) — min 32 char secret for session cookie signing
- `PORT` — HTTP port, defaults to `3000`

## Deployment

Deployed on Railway using Railpack. Config in `railway.json`.
