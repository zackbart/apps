# Eater repository guidance

## Current architecture

Only these directories contain active software:

- `worker/` — Cloudflare Hono Worker, D1, Firebase ID-token verification, AI Gateway, and Photon webhooks.
- `ios-uikit/` — UIKit iOS app, HealthKit reads, and widgets.
- `photon-bridge/` — Node 22 iMessage attachment and poll transport.

Everything under `deprecated/` is reference-only. Do not build, test, deploy, or add features there.

The application backend, database, and AI runtime run on Cloudflare. Firebase provides authentication only. The Photon bridge is the only active external transport.

## Commands

Worker:

```bash
cd worker
npm test
npm run typecheck
npm run dev
```

iOS:

```bash
xcodebuild -project ios-uikit/EaterUIKit.xcodeproj -scheme EaterUIKit -destination 'platform=iOS Simulator,name=iPhone 17 Pro' test
```

Photon bridge:

```bash
cd photon-bridge
npm run typecheck
```

## Product rules

- Firebase provides authentication only. Firestore is retired.
- D1 stores all active application data.
- Every authenticated Worker query must use the verified Firebase UID.
- Days use the user's local midnight boundary. iOS sends `X-Timezone`; the Worker stores valid timezones.
- HealthKit reads stay on iOS. The app syncs only active energy, steps, weight, height, birth date, and biological sex.
- Eater never writes to Apple Health.
- A calorie budget requires a complete body profile. Do not restore a flat BMR fallback.
- Active energy has priority. Health steps are the next fallback. Manual daily steps are the final activity fallback.
- Meal logging uses the Worker draft flow. Do not restore the old analyze and confirm wrappers.
- MCP and OAuth are retired. Do not add them to the Worker.

## Editing rules

- New backend work belongs in `worker/`.
- New iOS work belongs in `ios-uikit/`.
- Preserve D1 migration history. Add a migration for schema changes.
- Keep API shapes camelCase. Use snake_case only at SQLite and model-output boundaries.
- Update tests with behavior changes.

## Deployment

The Worker deploys as `eater` at `https://eater.onemany.workers.dev`. Apply D1 migrations before code that depends on them. Firebase project configuration remains required for iOS sign-in and Worker token verification.
