# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), Claude analyzes it via the Anthropic vision API, and the app stores/displays calorie and macronutrient estimates. Stack: TanStack Start, Drizzle ORM, SQLite (better-sqlite3), Anthropic API, Tailwind CSS v4.

## Commands

```bash
npm run dev            # Start dev server on port 3000
npm run build          # Production build → dist/
npm run start          # Production server (node server.mjs)
npm run test           # Run tests (vitest run)
npm run db:generate    # Generate migration after schema changes
npm run db:migrate     # Apply pending migrations
npm run db:studio      # Open Drizzle Studio (visual DB browser)
```

## Architecture

**TanStack Start (SSR + file-based routing):** Routes live in `src/routes/` and are auto-discovered by the TanStack router plugin. The generated route tree is at `src/routeTree.gen.ts` (do not edit manually). Server functions use `createServerFn` from `@tanstack/react-start` and live in `src/server-functions/`.

**Data flow for meal analysis:**
1. Client calls `analyzeMeal` server function with base64 image + description
2. Server function sends image/text to Claude (`claude-sonnet-4-6`) with a structured JSON prompt
3. Response is parsed and inserted into SQLite via Drizzle ORM
4. Result returned to client for display

**Database:** Single `meals` table defined in `src/db/schema.ts`. Drizzle client in `src/db/index.ts` uses better-sqlite3 with WAL mode. Migrations are in `drizzle/`. Default DB path: `./data/eater.db` (override with `DATABASE_URL` env var).

**Production server:** `server.mjs` is a plain Node.js HTTP server that wraps the TanStack Start handler from `dist/server/server.js`. Docker runs migrations automatically on startup.

## Path Aliases

Both `#/*` and `@/*` map to `./src/*` (configured in tsconfig.json and package.json imports). The codebase uses `#/` by convention.

## Environment Variables

- `ANTHROPIC_API_KEY` (required) — Anthropic API key
- `DATABASE_URL` — SQLite path, defaults to `./data/eater.db`
- `PORT` — HTTP port, defaults to `3000`
- `TIMEZONE` — IANA timezone for day boundaries (e.g. `America/New_York`), defaults to `UTC`
