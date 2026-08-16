# Eater repository guidance

The active software is `worker/`, `ios-uikit/`, and `photon-bridge/`. Everything under `deprecated/` is reference-only.

Use `AGENTS.md` as the full repository guide. New backend work belongs in the Cloudflare Worker. New client work belongs in the UIKit app. Firebase provides authentication only; Firestore, Railway, MCP, OAuth, and the SwiftUI app are retired.
