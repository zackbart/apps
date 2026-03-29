# Eater – Food Macro Tracker

AI-powered food macro tracker. Upload a photo of your meal and get instant calorie/protein/carb/fat estimates powered by Claude (Anthropic).

**Stack:** Hono (Bun) · TanStack Start · SwiftUI · Firebase/Firestore · Anthropic API · Tailwind CSS v4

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

# Install both packages
cd api && bun install && cd ..
cd web && bun install && cd ..
```

### 2. Set environment variables

Create `api/.env` and `web/.env` — see Environment Variables below.

### 3. Start dev servers

```bash
# Terminal 1: API on port 3001
cd api && bun dev

# Terminal 2: Web on port 3000
cd web && bun dev
```

Visit [http://localhost:3000](http://localhost:3000)

---

## Project Structure

```
eater/
├── api/              ← Hono REST API (Bun)
│   └── src/
│       ├── index.ts          # App entry, route mounting, CORS
│       ├── middleware/auth.ts # Firebase ID token verification
│       ├── routes/            # meals, burns, steps, strava, connections
│       ├── lib/               # db, day-boundary, calories
│       └── types.ts
├── web/              ← TanStack Start frontend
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

---

## Design

See [`DESIGN-GUIDELINES.md`](./DESIGN-GUIDELINES.md) for the shared design system used across web and iOS. This is the single source of truth for colors, typography, spacing, components, and animation patterns.

---

## Deployment

Two Railway services, each with their own `railway.json`:
- **api/** — `bun src/index.ts`, healthcheck at `/health`
- **web/** — `node dist/server/server.js`, healthcheck at `/`
