# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Eater is an AI-powered food macro tracker. Users upload a meal photo (or provide a text description), the Cloudflare Worker analyzes it with Luna through AI Gateway, and the app stores/displays calorie and macronutrient estimates in D1.

> **Current preview architecture:** `worker/` is the active replacement backend on Cloudflare. It uses Hono, D1, Firebase ID-token auth, Cloudflare AI Gateway, and Photon. MCP and OAuth are retired and must not be added to the Worker. The old `api/` and `mcp/` packages remain only as migration/cutover references until their Railway services are retired.

## Project Structure

The active preview has a native iOS app and one Cloudflare Worker. Legacy Railway packages remain during cutover:

```
eater/
├── worker/    ← Active preview Hono Worker — D1, AI Gateway, Firebase ID token auth, Photon
├── ios/       ← Native SwiftUI iOS app — HealthKit stays native; app data syncs through the Worker
├── api/       ← Legacy Railway API retained during cutover
├── mcp/       ← Retired MCP/OAuth service retained only until Railway cleanup
└── firestore.rules
```

> **Note:** the standalone web app and MCP connector are retired. iOS is the only app front-end. Do not restore the MCP consent page or OAuth endpoints.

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

### Legacy MCP (`mcp/`) — retired

Do not develop or deploy this package. It remains only until the old Railway service is removed.

### iOS (`ios/eater/`)
```bash
xcodebuild -scheme 'eater (Debug)' -destination 'platform=iOS Simulator,name=iPhone 17 Pro' build
```
The shared schemes are **`eater (Debug)`** and **`eater (Release)`** (quote them — the names contain a space); there is no plain `eater` scheme. SPM dependencies managed in Xcode. See `ios/SETUP.md` for full setup.

## Architecture

### Auth

iOS authenticates to the Worker with `Authorization: Bearer <firebase-id-token>`. No session cookies or OAuth provider are used. The Worker verifies Firebase ID tokens and uses the Firebase UID to scope every D1 query.

### API (Hono + Node)
Routes in `api/src/routes/`, each exported as a Hono sub-app and mounted in `api/src/index.ts`. The `/health` endpoint is unauthenticated; everything else requires a valid Firebase ID token. This is the legacy Railway implementation; new backend work belongs in `worker/`.

Key route files (all mounted in `index.ts`):
- `meals.ts` — `POST /meals/analyze` (Anthropic API call), `POST /meals/confirm`, `POST /meals/relog/:id`, `POST /meals/:id/edit`, `DELETE /meals/:id`, `GET /meals`, `GET /meals/today`
- `burns.ts` — `GET /burns`, `GET /burns/today`
- `steps.ts` — `GET/POST /settings/steps`
- `profile.ts` — `/profile`
- `daily-summaries.ts` — `/daily-summaries`
- `challenges.ts` — `/challenges`
- `crews.ts` — `/crews`
- iOS backward-compat aliases in index.ts: `POST /api/analyze-meal` → `analyzeMealHandler`, `POST /api/confirm-meal` → `confirmMealHandler`

### Web — retired
**The standalone `web/` service has been removed.** There is no consent page or other user-facing web surface. The installable PWA idea was rejected because it cannot read HealthKit.

### iOS (SwiftUI)
Uses Firebase iOS SDK for auth and sends Firebase ID tokens to the Worker for all app data. HealthKit reads stay native, then sync through `/health/sync`. Meal analysis, meals, activity, and settings use Worker routes backed by D1. Workouts and the crew/challenge social features are cut from the preview scope (tables dropped in migration 0005; iOS screens pending removal). Services are `@Observable @MainActor` classes injected via SwiftUI `.environment()`. Config values come from xcconfig → Info.plist → `Config.swift`.

### Legacy Railway logging (evlog)
Both Node services use the [`evlog`](https://www.npmjs.com/package/evlog) library for structured **wide-event** logging — one event per HTTP request. `initLogger(...)` is called once at the top of each `index.ts` (service/version pulled from Railway's `RAILWAY_SERVICE_NAME` / `RAILWAY_GIT_COMMIT_SHA`, env from `NODE_ENV`). The per-request middleware is mounted early — `evlog({ exclude: ['/health'], redact: true })` — via the framework adapters (`evlog/hono` in `api/`, `evlog/express` in `mcp/`):
- It runs **before** the body-size/JSON-parse step so oversized-body 413s and parse failures still emit a wide event.
- `/health` is excluded so Railway's frequent healthcheck doesn't flood logs; `redact: true` scrubs PII (Authorization/cookies are already stripped by evlog's safe-header filter).
- evlog auto-detects no-TTY (Railway) → compact JSON per request; pretty single lines locally.
- Handlers enrich the request's event via `c.get('log')?.set({...})` (Hono) / the request `log` (Express) — e.g. `meals.ts` attaches AI usage + meal confidence. The API's `app.onError` records throws on the wide event; `EvlogError` carries structured `status`/`why`/`fix`/`link`.

## Key Business Logic

**Day boundary:** Days run midnight to midnight in the user's local timezone. The Worker accepts an `X-Timezone` header and implements boundaries in `worker/src/lib/time.ts`; iOS uses `DayBoundary.swift`. Timezone resolution is header → `user_settings.timezone` (refreshed from valid headers) → `DEFAULT_TIMEZONE`, so header-less channels (SMS/MCP) share the app's timezone.

**Meal time model (Worker/D1):** meals store `consumed_at` (when eaten, editable via `PATCH /meals/:id`), `created_at` (when logged), `updated_at` (last edit) — all UTC ISO strings — plus `consumed_date`, the local calendar day assigned from `consumed_at` at write time. `consumed_date` is a stored business fact; day queries never recompute it. Day totals are aggregated from `meals` on read (`GROUP BY consumed_date`); there is no `daily_summaries` rollup table.

**Calorie budget:** `budget = basal (BMR) + active energy`, computed in `api/src/lib/calories.ts` (`computeBudget`). Basal is a real BMR derived from body stats when available — Katch-McArdle (`370 + 21.6·LBM`) when body composition is known, else Mifflin-St Jeor — falling back to a flat `FLAT_BMR = 1500` proxy when no body stats exist. Active energy comes from steps and/or Apple Health workout burns, de-duplicated so a day with both steps and a separate workout burn isn't double-counted. The crude legacy `round(1500 + dailySteps × 0.035)` survives only as the `/settings/steps` display contract (`dailyStepCalories`), not as the budget itself. Step settings still live in `user_settings/{userId}` (`dailySteps`, `dailyStepCalories`).

**Meal analysis (Worker):** one camelCase `MealAnalysis` shape end-to-end (snake_case only at the model-output and SQLite boundaries). The composable loop is the draft flow in `worker/src/routes/meals.ts`: `POST /meals/drafts` analyzes and saves when confidence is high, else parks a `meal_drafts` row with questions; `POST /meals/drafts/:id/answers` refines server-side and saves atomically (meal insert + draft delete in one batch); `/confirm` accepts the assumed answers; `POST /meals/:id/edit` refines a saved meal with a free-text prompt. Any channel drives this with an opaque draft id — clients never round-trip the analysis. The legacy `/meals/analyze` + `/meals/confirm` wrappers (and the `/api/analyze-meal` / `/api/confirm-meal` aliases) are gone — the draft flow is the only way to log a meal.

**Meal analysis (legacy api/):** `api/src/routes/meals.ts`. Sends an optional image (base64) + description to Claude with a nutritionist system prompt (the prompt — including the USDA per-100g reference table and gram-based calculation instructions — is built in `api/src/lib/prompts.ts`). Base model is chosen by input: **`claude-sonnet-4-6`** when an image is present, **`claude-haiku-4-5-20251001`** for text-only. The model returns a per-component breakdown, not a single total — JSON shape: `{ name, items: [{ name, quantity, calories, protein_g, carbs_g, fat_g, fiber_g }], confidence, questions: [...], user_provided_values? }`. Totals are summed from `items`.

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
- `planned_workouts` — self-authored workout intentions (status `planned`/`completed`/`skipped`)
- `user_settings` — doc ID is `userId`, fields: `dailySteps`, `dailyStepCalories` (plus body stats for BMR)
- `users`, `crews`, `crew_memberships`, `challenges`, `challenge_participants`, `reactions`, `daily_budgets` — social/challenge features (see `crews.ts` / `challenges.ts`)

All `createdAt` values are ISO 8601 UTC strings (not Firestore Timestamps), enabling lexicographic range queries for the day boundary.

## Design System

See `DESIGN-GUIDELINES.md` in the project root. Always reference this when making visual/styling changes. It defines the color palette, typography, spacing, component patterns, and animation guidelines.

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

## Skills

Project-level skills in `.agents/skills/` — always invoke when working in a skill's domain.

| Domain | Skill | When |
|--------|-------|------|
| Hono backend | `hono` | Routes, middleware, validation, testing |
| Firebase Auth | `firebase-auth-basics` | Auth flows, tokens, ID token verification |
| Firestore | `firebase-firestore-standard` | Collections, queries, security rules |

Global skills (available in all projects): `use-railway`, `sentry-fix-issues`, `deslop`, `code-review-excellence`, `defuddle`, `agent-browser`, `ui-design-ethos`, `emil-design-eng`.

## Deployment

The active backend is the Cloudflare Worker in `worker/`, deployed as `eater` at `https://eater.onemany.workers.dev`. It uses D1 and Cloudflare AI Gateway. The old Railway `api/`, `mcp/`, and `web/` services are retirement targets after cutover; do not add new functionality to them.
