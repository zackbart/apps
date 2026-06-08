# Eater – Food Macro Tracker

AI-powered food macro tracker. Upload a photo of your meal and get instant calorie/protein/carb/fat estimates powered by Claude (Anthropic).

**Stack:** Hono (Node) · Express + MCP (Node) · SwiftUI · Firebase/Firestore · Anthropic API

---

## Features

- Upload a food photo with an optional text description
- Claude analyzes the image, estimates portion size, returns structured macros
- Today's calorie budget based on daily steps (TDEE formula)
- History page with meals and burns grouped by day
- Apple Health (HealthKit) integration on iOS for activity/calorie sync
- Google and Apple sign-in
- Native iOS app; a Claude.ai MCP connector (OAuth 2.1) exposes read/write tools

---

## Quick Start

### 1. Clone and install

```bash
git clone <repo>
cd eater

# Install both Node services
cd api && npm install && cd ..
cd mcp && npm install && cd ..
```

### 2. Set environment variables

Create `api/.env` and `mcp/.env` - see Environment Variables below.

### 3. Start dev servers

```bash
# Terminal 1: API on port 3001
cd api && npm run dev

# Terminal 2 (for the Claude.ai connector + its OAuth consent page): MCP on port 3002
cd mcp && npm run dev
```

The iOS app is the user-facing client (see `ios/SETUP.md`). The MCP service
also serves the OAuth consent page at `/oauth/consent` for the Claude.ai connector.

---

## Project Structure

```
eater/
├── api/              ← Hono REST API (Node)
│   ├── src/
│   │   ├── index.ts          # App entry, route mounting, CORS, evlog
│   │   ├── middleware/auth.ts # Firebase ID token verification
│   │   ├── routes/            # meals, burns, steps, profile, daily-summaries, crews, challenges
│   │   ├── lib/               # db, day-boundary, calories (BMR), prompts, grounding, nutrition-table, confidence
│   │   └── types.ts
│   └── evals/                 # offline calorie-accuracy eval harness (dev tooling, not user-facing)
├── mcp/              ← Express MCP server (Node) — Claude.ai connector, OAuth 2.1
│   └── src/
│       ├── index.ts          # Express app, /mcp transport
│       ├── oauth/            # provider, store, router, consent-page (DCR + auth code + PKCE)
│       ├── mcp/              # server + read/write tools
│       ├── middleware/       # bearer-auth
│       └── lib/              # db, day-boundary, aggregates
├── ios/              ← Native SwiftUI app
│   └── eater/eater/
│       ├── Models/           # Firestore-backed Codable structs
│       ├── Services/         # Auth, Meals, Burns, Steps, HealthKit
│       ├── Views/            # SwiftUI screens
│       └── Utilities/        # Day boundary, colors, config
└── firestore.rules           # Firestore security rules
```

---

## Environment Variables

### API (`api/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | – | Anthropic API key |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Yes* | – | Firebase service account JSON string |
| `FIREBASE_PROJECT_ID` | Yes* | – | Firebase project ID (alternative to service account key) |
| `TIMEZONE` | No | `UTC` | IANA timezone for day boundaries |
| `PORT` | No | `3001` | HTTP port |
| `ALLOWED_ORIGINS` | No | localhost dev origins | Comma-separated CORS allowlist (native iOS sends no origin and is allowed) |
| `EATER_TIERED_MODEL` | No | – | Stronger model to escalate to on low-confidence image meals (e.g. `claude-opus-4-8`) |
| `EATER_MULTISAMPLE_COUNT` | No | – | Extra analysis samples on uncertain meals (agreement-based confidence) |

*One of `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` is required. Structured logging (`evlog`) also reads Railway-injected `RAILWAY_SERVICE_NAME` / `RAILWAY_GIT_COMMIT_SHA` / `NODE_ENV` when present — none required locally.

### MCP (`mcp/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Yes* | – | Firebase service account JSON string |
| `FIREBASE_PROJECT_ID` | Yes* | – | Firebase project ID (alternative) |
| `MCP_BASE_URL` | Yes | – | Public origin of this service (OAuth issuer + consent page) |
| `FIREBASE_WEB_API_KEY` | Yes | – | Firebase **web** API key — Google sign-in on the consent page |
| `FIREBASE_WEB_APP_ID` | Yes | – | Firebase **web** app ID — for the consent page |
| `FIREBASE_WEB_AUTH_DOMAIN` | No | `<projectId>.firebaseapp.com` | Firebase auth domain for the consent page |
| `FIREBASE_WEB_PROJECT_ID` | No | `FIREBASE_PROJECT_ID` | Firebase project ID for the consent page |
| `TIMEZONE` | No | `UTC` | IANA timezone for day boundaries |
| `PORT` | No | `3002` | HTTP port (Railway sets this automatically) |

*One of `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` is required.

> The `FIREBASE_WEB_*` values are the public Firebase Web SDK config (not secrets — they ship to the browser). The consent page's origin (`MCP_BASE_URL` host) must be added to **Firebase Auth → Settings → Authorized domains** for `signInWithPopup` to work.

---

## Design

See [`DESIGN-GUIDELINES.md`](./DESIGN-GUIDELINES.md) for the shared design system used across the iOS app and the MCP consent page. This is the single source of truth for colors, typography, spacing, components, and animation patterns.

---

## Deployment

Two Railway services, each with their own `railway.json`. Both run Node 22 (Railpack) with a `tsc → node dist/index.js` build pattern:
- **api/** — `node dist/index.js`, healthcheck at `/health`
- **mcp/** — `node dist/index.js`, healthcheck at `/health`. Also serves the OAuth consent page at `/oauth/consent`.

> The old `web/` service (TanStack Start) has been retired — its only remaining job, the OAuth consent page, now lives in `mcp/`. When deploying this change: delete the `web` Railway service and retire/repoint its custom domain.
