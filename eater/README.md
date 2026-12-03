# Eater

Eater is a native iOS food and macro tracker. The app analyzes meal photos and text, tracks daily nutrition, and uses Apple Health activity and body data for personalized calorie budgets.

The application backend, database, and AI runtime run on Cloudflare. Firebase provides authentication only. The optional Photon bridge is a narrow transport for iMessage features that require a persistent Node process.

## Active software

- `worker/` — Cloudflare Worker using Hono, D1, Firebase ID-token auth, AI Gateway, and Photon webhooks.
- `ios-uikit/` — UIKit iOS app with HealthKit sync and calorie widgets.
- `photon-bridge/` — Small Node 22 transport for iMessage attachments and native polls.

Code under `deprecated/` is reference-only. Do not build, test, deploy, or extend it.

## Development

### Worker

```bash
cd worker
npm install
npm test
npm run typecheck
npm run dev
```

The Worker runs at `https://eater.onemany.workers.dev`. Copy `.dev.vars.example` to `.dev.vars` for optional local-only values.

### iOS

```bash
xcodebuild \
  -project ios-uikit/EaterUIKit.xcodeproj \
  -scheme EaterUIKit \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro' \
  test
```

Copy the Firebase iOS configuration to `ios-uikit/EaterUIKit/Resources/GoogleService-Info.plist`. The file is ignored by Git.

### Photon bridge

```bash
cd photon-bridge
npm install
npm run typecheck
npm start
```

See `photon-bridge/README.md` for its environment and Keychain launcher.

## Data and authentication

D1 is the application database. Firebase remains only for user authentication. The iOS app sends Firebase ID tokens to the Worker, and every D1 query uses the verified Firebase UID.

The iOS app reads Apple Health data and sends selected daily values to `POST /health/sync`. Eater does not write to Apple Health.

## Deployment

- Apply D1 migrations from `worker/migrations/`.
- Deploy the Worker with `cd worker && npm run deploy`.
- Build and ship the `EaterUIKit` Xcode scheme.
- Run `photon-bridge/` only when the iMessage channel is enabled.
