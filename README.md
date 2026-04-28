# Eater – Food Macro Tracker

AI-powered food macro tracker. Upload a photo of your meal and get instant calorie/protein/carb/fat estimates powered by Claude (Anthropic).

**Stack:** Hono (Node) · TanStack Start · SwiftUI · Firebase/Firestore · Anthropic API · Tailwind CSS v4

---

## Features

- Upload a food photo with an optional text description
- Claude analyzes the image, estimates portion size, returns structured macros
- Today's calorie budget based on daily steps (TDEE formula)
- History page with meals and burns grouped by day
- Strava integration for automatic activity/calorie sync
- Apple Health (HealthKit) integration on iOS
- Google and Apple sign-in
- Native iOS app + web app sharing the same backend

---

## Quick Start

### 1. Clone and install

```bash
git clone <repo>
cd eater

# Install all three services
cd api && npm install && cd ..
cd mcp && npm install && cd ..
cd web && npm install && cd ..
```

### 2. Set environment variables

Create `api/.env`, `mcp/.env`, and `web/.env` - see Environment Variables below.

### 3. Start dev servers

```bash
# Terminal 1: API on port 3001
cd api && npm run dev

# Terminal 2: Web on port 3000
cd web && npm run dev

# Terminal 3 (optional, for Claude.ai connector): MCP on port 3002
cd mcp && npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

---

## Project Structure

```
eater/
├── api/              ← Hono REST API (Node)
│   └── src/
│       ├── index.ts          # App entry, route mounting, CORS
│       ├── middleware/auth.ts # Firebase ID token verification
│       ├── routes/            # meals, burns, steps, strava, connections
│       ├── lib/               # db, day-boundary, calories
│       └── types.ts
├── mcp/              ← Express MCP server (Node) — Claude.ai connector, OAuth 2.1
│   └── src/
│       ├── index.ts          # Express app, /mcp transport
│       ├── oauth/            # provider, store, router (DCR + auth code + PKCE)
│       ├── mcp/              # server + read-only tools
│       ├── middleware/       # bearer-auth
│       └── lib/              # db, day-boundary, aggregates
├── web/              ← TanStack Start frontend (Node)
│   └── src/
│       ├── routes/           # File-based routing (auto-discovered)
│       ├── components/       # UI components (shadcn/ui)
│       ├── lib/api.ts        # Fetch wrapper with Firebase ID token
│       └── db/index.ts       # Firebase client SDK
├── ios/              ← Native SwiftUI app
│   └── eater/eater/
│       ├── Models/           # Firestore-backed Codable structs
│       ├── Services/         # Auth, Meals, Burns, Steps, Strava, HealthKit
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
| `SESSION_SECRET` | Yes | – | Min 32 chars, for Strava OAuth state signing |
| `STRAVA_CLIENT_ID` | No | – | Strava API client ID |
| `STRAVA_CLIENT_SECRET` | No | – | Strava API client secret |
| `PORT` | No | `3001` | HTTP port |

*One of `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` is required.

### Web (`web/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY` | Yes | – | Firebase API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | – | Firebase auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Yes | – | Firebase project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Yes | – | Firebase storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | – | Firebase messaging sender ID |
| `VITE_FIREBASE_APP_ID` | Yes | – | Firebase app ID |
| `VITE_API_BASE_URL` | No | `http://localhost:3001` | API server URL |
| `VITE_MCP_BASE_URL` | No | `http://localhost:3002` | MCP server URL (used by `/oauth/consent`) |

### MCP (`mcp/.env`)

| Variable | Required | Default | Description |
|---|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Yes* | – | Firebase service account JSON string |
| `FIREBASE_PROJECT_ID` | Yes* | – | Firebase project ID (alternative) |
| `MCP_BASE_URL` | Yes | – | Public origin of this service (OAuth issuer) |
| `WEB_BASE_URL` | Yes | – | Public web origin (OAuth consent redirect target) |
| `TIMEZONE` | No | `UTC` | IANA timezone for day boundaries |
| `PORT` | No | `3002` | HTTP port (Railway sets this automatically) |

*One of `FIREBASE_SERVICE_ACCOUNT_KEY` or `FIREBASE_PROJECT_ID` is required.

---

## Design

See [`DESIGN-GUIDELINES.md`](./DESIGN-GUIDELINES.md) for the shared design system used across web and iOS. This is the single source of truth for colors, typography, spacing, components, and animation patterns.

---

## Deployment

Three Railway services, each with their own `railway.json`. All three run Node 22 (Railpack) with a `tsc → node dist/index.js` build pattern (web uses Vite for build):
- **api/** — `node dist/index.js`, healthcheck at `/health`
- **mcp/** — `node dist/index.js`, healthcheck at `/health`
- **web/** — `node dist/server/server.js`, healthcheck at `/`
