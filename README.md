# Eater – Food Macro Tracker

AI-powered food macro tracker. Upload a photo of your meal and get instant calorie/protein/carb/fat estimates powered by Claude (Anthropic).

**Stack:** TanStack Start · Firebase/Firestore · Anthropic API · Tailwind CSS v4

---

## Features

- Upload a food photo with an optional text description
- Claude analyzes the image, estimates portion size, returns structured macros
- View results: calories, protein, carbs, fat, confidence level, and portion reasoning
- Today's totals displayed on the home page
- History page with all meals grouped by day with daily totals
- Google sign-in with multi-user support
- All entries persisted to Firestore (per-user isolation)

---

## Quick Start (Development)

### 1. Clone and install

```bash
git clone <repo>
cd eater
npm install
```

### 2. Set environment variables

```bash
cp .env.example .env
# Edit .env and fill in your keys
```

### 3. Start dev server

```bash
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | – | Your Anthropic API key |
| `FIREBASE_API_KEY` | Yes | – | Firebase API key |
| `FIREBASE_AUTH_DOMAIN` | Yes | – | Firebase auth domain |
| `FIREBASE_PROJECT_ID` | Yes | – | Firebase project ID |
| `FIREBASE_STORAGE_BUCKET` | Yes | – | Firebase storage bucket |
| `FIREBASE_MESSAGING_SENDER_ID` | Yes | – | Firebase messaging sender ID |
| `FIREBASE_APP_ID` | Yes | – | Firebase app ID |
| `TIMEZONE` | No | `UTC` | IANA timezone for day boundaries (e.g. `America/New_York`) |
| `SESSION_SECRET` | Yes | – | Min 32 char secret for session cookies (`openssl rand -hex 32`) |
| `PORT` | No | `3000` | HTTP server port |

---

## Production Build

```bash
npm run build   # Vite build → dist/
npm run start   # node server.mjs (port 3000)
```

---

## Deployment (Railway)

The app is configured for Railway with Railpack (`railway.json`). Set your environment variables in the Railway dashboard and deploy.

---

## Project Structure

```
src/
  db/
    schema.ts               # Meal type definition
    index.ts                # Firebase/Firestore client
  routes/
    __root.tsx              # SSR root layout (html/head/body)
    login.tsx               # Google sign-in page
    _authenticated.tsx      # Auth gate layout (redirects to /login)
    _authenticated/
      index.tsx             # Home: upload form + today's totals + macro results
      history.tsx           # History: meals grouped by day
  server-functions/
    auth.ts                 # Session create/read/destroy server functions
    analyze-meal.ts         # Anthropic vision API → Firestore insert (per-user)
    get-meals.ts            # Firestore query → user's meals
    get-today-totals.ts     # Firestore query → user's today totals
  router.tsx                # TanStack Router factory (getRouter)
  styles.css                # Tailwind CSS
server.mjs                  # Production HTTP server (static files + SSR)
railway.json                # Railway deployment config
```

---

## How It Works

1. User uploads a food photo (optionally adds a text description)
2. On submit, the `analyzeMeal` server function is called
3. The function sends the base64-encoded image + description to `claude-sonnet-4-6`
4. The system prompt instructs Claude to act as a nutrition expert:
   - First reason about portion size from visual cues (plate size, utensils, etc.)
   - Then estimate macronutrients for that portion
   - Return **strict JSON** with: `name`, `calories`, `protein_g`, `carbs_g`, `fat_g`, `confidence` (low/medium/high), `portion_notes`
5. The result is saved to Firestore and displayed to the user
6. The history page queries all meals, groups them by day, and sums daily totals
