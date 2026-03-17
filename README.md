# Eater – Food Macro Tracker

AI-powered food macro tracker. Upload a photo of your meal and get instant calorie/protein/carb/fat estimates powered by Claude (Anthropic).

**Stack:** TanStack Start · Drizzle ORM · SQLite (better-sqlite3) · Anthropic API · Tailwind CSS v4

---

## Features

- 📷 Upload a food photo with an optional text description
- 🤖 Claude analyzes the image, estimates portion size, returns structured macros
- 📊 View results: calories, protein, carbs, fat, confidence level, and portion reasoning
- 🗂️ History page with all meals grouped by day with daily totals
- 💾 All entries persisted to SQLite via Drizzle ORM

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
# Edit .env and fill in:
#   ANTHROPIC_API_KEY=sk-ant-...
#   DATABASE_URL=./data/eater.db
```

### 3. Run database migrations

```bash
mkdir -p data
npm run db:migrate
```

### 4. Start dev server

```bash
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | ✅ | – | Your Anthropic API key |
| `DATABASE_URL` | ❌ | `./data/eater.db` | Path to SQLite database file |
| `PORT` | ❌ | `3000` | HTTP server port |
| `TIMEZONE` | ❌ | `UTC` | IANA timezone for day boundaries (e.g. `America/New_York`) |

---

## Database (Drizzle ORM + SQLite)

Schema is defined in `src/db/schema.ts`. The single `meals` table stores:

| Column | Type | Description |
|---|---|---|
| `id` | integer PK | Auto-increment |
| `created_at` | text | ISO datetime (UTC) |
| `name` | text | Meal name from AI |
| `description` | text | User's text description |
| `calories` | real | Estimated calories |
| `protein_g` | real | Protein in grams |
| `carbs_g` | real | Carbohydrates in grams |
| `fat_g` | real | Fat in grams |
| `confidence` | text | `low` / `medium` / `high` |
| `portion_notes` | text | AI's portion size reasoning |

### Migration commands

```bash
npm run db:generate   # Generate new migration after schema changes
npm run db:migrate    # Apply pending migrations
npm run db:studio     # Open Drizzle Studio (visual DB browser)
```

---

## Production Build

```bash
npm run build   # Vite build → dist/
npm run start   # node server.mjs (port 3000)
```

---

## Docker Deployment (Home Lab)

### With Docker Compose (recommended)

1. Create a `.env` file:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   ```

2. Start:
   ```bash
   docker compose up -d
   ```

The app will be at `http://localhost:3000`.
Data is persisted in a Docker named volume (`eater_data`).
Migrations run automatically on container startup.

### With Docker directly

```bash
docker build -t eater .
docker run -d \
  -p 3000:3000 \
  -e ANTHROPIC_API_KEY=sk-ant-... \
  -v eater_data:/app/data \
  --name eater \
  eater
```

---

## Project Structure

```
src/
  db/
    schema.ts               # Drizzle table definitions (meals)
    index.ts                # Drizzle client (better-sqlite3)
  routes/
    __root.tsx              # SSR root layout (html/head/body)
    index.tsx               # Home: upload form + macro results
    history.tsx             # History: meals grouped by day
  server-functions/
    analyze-meal.ts         # Anthropic vision API → DB insert
    get-meals.ts            # DB query → all meals
  router.tsx                # TanStack Router factory (getRouter)
  styles.css                # Tailwind CSS
drizzle/                    # Generated SQL migrations
server.mjs                  # Production HTTP server wrapper
vite.config.ts              # TanStack Start + Vite config
drizzle.config.ts           # Drizzle Kit config
Dockerfile
docker-compose.yml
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
5. The result is saved to SQLite and displayed to the user
6. The history page queries all meals, groups them by day, and sums daily totals
