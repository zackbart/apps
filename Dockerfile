FROM node:22-alpine AS builder

# Install build tools for better-sqlite3 native module
RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ──────────────────────────────────────────────────────────────────────────────
# Production image
# ──────────────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS production

RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && \
    npm rebuild better-sqlite3

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/drizzle.config.ts ./drizzle.config.ts
COPY --from=builder /app/src/db ./src/db
COPY --from=builder /app/server.mjs ./server.mjs

# Persist SQLite database
VOLUME ["/app/data"]

ENV NODE_ENV=production
ENV DATABASE_URL=/app/data/eater.db
ENV PORT=3000

EXPOSE 3000

CMD sh -c "mkdir -p /app/data && npx drizzle-kit migrate && node server.mjs"
