# Backend platform evaluation

_Last updated: 2026-06-19_

Two questions came up about moving Eater's backend off its current stack
(**Firebase Auth + Firestore, with two Node 22 services — `api/` (Hono) and
`mcp/` (Express) — on Railway**):

1. Should we move the services to **edge functions** (Vercel Edge / Cloudflare Workers / Deno Deploy)?
2. Should we move off Firebase entirely to **Convex**?

Both were researched against current (2025–2026) sources. **Both answers are
"no, not for this app" today** — for different reasons. This doc records the
reasoning and sources so we don't re-litigate it from scratch.

## TL;DR

| Option | Verdict | One-line reason |
|---|---|---|
| **Edge functions** | ❌ No | `firebase-admin` needs gRPC/Node and won't run on edge — the exact Firestore-over-gRPC failure class we already hit with Bun. |
| **Convex** | ❌ Not worth migrating a working app | Better *greenfield* choice, but the headline win (reactivity) is something we already have via Firestore listeners, and it's a full rewrite of both services + the iOS data layer. |
| **If ever forced off Railway** | → Cloud Run / Vercel Node+Fluid / Fly | Keep `firebase-admin`; use a long-running **Node** runtime, never an edge runtime. |

---

## Part 1 — Edge functions

### Recommendation: stay on Node + Railway. Do not move to edge.

Edge functions solve problems Eater doesn't have (global cold-start latency,
planet-scale autoscaling) while reintroducing the exact failure class we
already got burned by — runtimes that can't reach Firestore over gRPC.

### Why, specific to this system

1. **`firebase-admin` is the dealbreaker.** Both services read/write Firestore
   through the Admin SDK, which depends on Node internals and, for Firestore, a
   gRPC client. Current state across edge targets:
   - **Cloudflare Workers:** firebase-admin doesn't work; Workers gained a large
     `node:*` compat surface in 2025 but **gRPC is explicitly not included**, and
     Cloudflare's own guidance is Workers "currently can't integrate with many
     gRPC-only services" — which is what Firestore-via-Admin-SDK needs.
   - **Deno Deploy:** Admin SDK "known not to work"; a 2024–2025 issue reports it
     **fails with a DNS failure resolving `firestore.googleapis.com`** — the same
     class as our "Bun on Railway couldn't reach Firestore over gRPC" scar.
   - **Vercel Edge Runtime:** same root cause — Admin SDK relies on Node libraries
     unavailable in the Edge runtime.
   - **Workaround cost:** the only clean part is ID-token *verification*
     (`firebase-auth-cloudflare-workers`, Web-Crypto only). *Firestore access*
     would be a rewrite onto the Firestore REST API via small single-maintainer
     libraries, losing `FieldValue.increment`, transactions, and batched writes.

2. **The app is single-user and already works.** Edge's wins (cold starts,
   geo-distribution, autoscale) are non-problems here; running compute far from
   the single Firestore region can *hurt* latency. Net cost, no upside.

3. **Even the long Anthropic call points to Node, not edge.** Vercel has
   **deprecated its Edge runtime** in favor of Node + Fluid compute (up to
   800s / 1800s beta); Railway/Node already has no execution-time limit.
   Cloudflare Workers could technically handle the 10–30s call (CPU-time limited,
   not wall-clock; up to 5-min CPU opt-in since Mar 2025) — but that lone point
   doesn't outweigh the firebase-admin blocker.

### Sources (edge)

- Cloudflare Workers CPU limits (5-min opt-in, unlimited wall-clock, Mar 2025): https://developers.cloudflare.com/changelog/post/2025-03-25-higher-cpu-limits/
- Cloudflare Workers platform limits: https://developers.cloudflare.com/workers/platform/limits
- Cloudflare "A year of improving Node.js compatibility in Workers" (2025, no gRPC): https://blog.cloudflare.com/nodejs-workers-2025/
- Cloudflare gRPC-from-Workers limitation: https://github.com/cloudflare/workerd/discussions/4534
- Vercel — Edge Functions deprecated, use Node.js runtime + Fluid compute: https://vercel.com/docs/functions/runtimes/edge/edge-functions
- Vercel function duration limits (Fluid up to 800s / 1800s beta): https://vercel.com/docs/functions/configuring-functions/duration
- firebase-admin on Workers + Firestore-via-REST: https://blog.cloudboost.io/how-to-use-googles-firestore-with-cloudflare-s-edge-worker-37f04eb838cc
- firebase-auth-cloudflare-workers (zero-dep ID-token verify on edge): https://github.com/Code-Hex/firebase-auth-cloudflare-workers
- firebase-admin known not to work on Deno: https://github.com/firebase/firebase-admin-node/discussions/1820
- Deno DNS failure reaching firestore.googleapis.com (Node works): https://github.com/denoland/deno/issues/27384

> **In flux:** Vercel's Edge→Node consolidation is recent and still rolling out;
> Cloudflare's `nodejs_compat` surface keeps expanding (gRPC absent as of mid-2025
> but worth a recheck). None of this changes the call today.

---

## Part 2 — Convex

### Recommendation: don't migrate the working app. Convex is the better *greenfield* choice, not worth a rewrite here.

The headline reason to want Convex — reactivity — is something Eater **already
has** via Firestore listeners, so it's a wash rather than a win. The two areas
where Convex would genuinely shine (transactional rollups, one unified backend)
don't outweigh rewriting both Node services, the iOS data layer, and the OAuth
provider, plus a live-data cutover.

### The four deciding signals

- 🟡 **The Swift client is the make-or-break — and it's pre-1.0.**
  `get-convex/convex-swift` is official (Apache-2.0, built on the Convex Rust
  core) and supports live reactive subscriptions (Combine `Publisher`),
  mutations, actions, and custom OIDC auth — but it's **v0.8.1 (Feb 2026),
  ~48 stars**, far less battle-tested than the Firebase iOS SDK, with **no
  first-class file upload/download** in the Swift API (you'd use Convex file
  storage over HTTP). Our only client is this native app; betting its sole data
  path on a 0.x library is the single biggest risk — and the kind of surprise we
  reverted Bun to avoid.
- 🟢 **Auth: keep Firebase, zero rewrite.** Firebase is a real OIDC issuer, so
  Convex validates Firebase ID tokens natively (`domain:
  https://securetoken.google.com/<PROJECT_ID>`, `applicationID: <PROJECT_ID>`).
  Google/Apple sign-in stay entirely on the Firebase iOS SDK; the MCP consent
  page is unaffected. The scariest-sounding part is actually the safest.
- 🟢 **Long Anthropic calls fit.** Convex actions time out at **10 minutes**
  (managed cloud); a 10–30s+ call sits far under. Use a `"use node"` action for
  the Anthropic SDK, `await` all promises, and mind the **5 MiB argument cap** on
  Node actions (base64 meal photos can be large → use file storage). _Self-hosted
  caveat: a reported 10-**second** action timeout in some self-host configs —
  verify if self-hosting._
- 🔴 **The MCP + self-hosted OAuth 2.1 provider is the hardest piece — and it
  undercuts the point.** Our bespoke AS (DCR + PKCE + refresh-family revocation
  per RFC 6819) doesn't drop cleanly onto Convex httpActions; the official Convex
  MCP Gateway component is built to *bridge to an external IdP* (Clerk/Auth0), not
  replicate a fully self-hosted provider. Realistic path: **keep the Express MCP
  service and point it at Convex** — meaning you still run a separate Node service
  and don't reach "one unified backend," which is most of Convex's appeal.

### What would genuinely improve

- **Transactional rollups.** The `daily_summaries` `FieldValue.increment`
  gymnastics become a clean atomic mutation — Convex mutations are fully
  serializable. Clearest real win.
- **Cost / lock-in.** Free Starter plan is ample for a single user (could undercut
  Railway), and Convex is **open-source and self-hostable** (FSL→Apache-2.0 core,
  Rust, runs on Railway, Postgres/SQLite backing). Low lock-in.

### Reactivity & data-model fit

`userId`-scoped queries and ISO-string day-boundary range queries port directly.
Reactivity itself is a **wash** — Eater already gets real-time UI from Firestore
listeners, so Convex's headline feature replaces something that already works.

### Migration effort — high

Data export (`gcloud firestore export` → transform → import) is mechanical. The
real cost is rewriting all Admin-SDK access (`api/` + `mcp/`) as Convex
functions, repointing iOS off the Firebase SDK data layer onto convex-swift, and
re-validating the OAuth provider — effectively rewriting both backends and the
iOS data layer at once, on an app that already works.

### Lowest-risk way to validate (if the itch persists)

A throwaway **one vertical slice** (~1–2 days) settles ~80% of the decision:

1. iOS: drop in convex-swift, wire `ConvexClientWithAuth` to the existing Firebase
   ID token (proves the Swift client **and** the auth path together).
2. One reactive query (`list_meals` for the signed-in user) live in SwiftUI.
3. One `"use node"` action doing a real Anthropic meal-analysis call end-to-end
   (proves action limits + payload sizing).
4. One transactional mutation updating a `daily_summary` (proves the rollup win).

If the 0.x Swift client feels solid there, *then* scope the MCP/OAuth port
separately. Until that slice clears, Firebase + Node is the right call.

### Sources (Convex)

- convex-swift client repo: https://github.com/get-convex/convex-swift
- Convex iOS & macOS Swift docs: https://docs.convex.dev/client/swift
- "Introducing Convex for Swift": https://stack.convex.dev/introducing-convex-for-swift
- Custom OIDC provider (Firebase-as-issuer): https://docs.convex.dev/auth/advanced/custom-auth
- Firebase-as-OIDC walkthrough: https://medium.com/@spencerbergamo/convexprovider-with-firebase-auth-the-server-side-oidc-solution-058d01bc4e19
- Actions (10-min timeout, fetch): https://docs.convex.dev/functions/actions
- Runtimes (V8 vs `"use node"`): https://docs.convex.dev/functions/runtimes
- Self-hosted action-timeout report (#241, Oct 2025): https://github.com/get-convex/convex-backend/issues/241
- HTTP actions: https://docs.convex.dev/functions/http-actions
- Convex MCP Gateway component (DCR + IdP bridge): https://www.convex.dev/components/convex-mcp-gateway
- Data import/export: https://docs.convex.dev/database/import-export/
- Firebase→Convex migration guide (third-party): https://www.schemets.com/blog/firebase-to-convex-migration-guide
- Starter plan / limits: https://news.convex.dev/introducing-the-new-convex-starter-plan-pay-for-only-what-you-need/ · https://docs.convex.dev/production/state/limits
- Self-hosting (open source, Railway): https://docs.convex.dev/self-hosting · https://github.com/get-convex/convex-backend

> **In flux:** convex-swift is pre-1.0 and moving fast (treat capabilities as a
> moving target); the self-hosted action timeout is contested (10 min cloud vs a
> reported 10 s self-hosted); the MCP Gateway's OAuth story is bridge-to-IdP, not
> a drop-in for a fully self-hosted authorization server — verify against our
> exact OAuth requirements before relying on it.

---

## Bottom line

The current stack (Firebase + two Node services on Railway) is the right call
for a single-user app that values boring reliability. The friction that prompts
these questions — `firebase-admin`/gRPC awkwardness — is real but mild, and
neither alternative removes it without a large rewrite and new risk. Revisit
Convex if Eater ever goes multi-tenant or a greenfield rewrite happens anyway;
revisit the hosting question (toward Cloud Run / Vercel Node, **not** edge) only
if forced off Railway.
