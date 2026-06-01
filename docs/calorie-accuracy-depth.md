# Depth / LiDAR Portion Capture — Exploratory Proposal

> **Status:** Exploratory proposal. **NOT approved to build.** Separate from the main accuracy build (`docs/calorie-accuracy.md`) and its research (`docs/calorie-accuracy-research.md`, Part 2 lever G / shortlist #8). This proposes the capture-UX change the main brief explicitly **deferred** — it needs explicit sign-off from Zack before anyone writes code.
> **Owner:** Zack
> **Question:** Should Eater add iPhone depth/LiDAR portion capture, and if so, what does it actually buy us — honestly?

## TL;DR

Depth/LiDAR recovers **absolute metric scale** — the one thing a flat photo fundamentally cannot. That makes it the **highest-ceiling lever for the *portion* sub-problem**, which the research pins as ~half of total calorie error. But it is **not an end-to-end calorie-accuracy silver bullet**, and the doc below is written to make that unmissable.

Calorie error has three stages:

1. **Volume** — how much space the food occupies.
2. **Mass** — volume × density (the per-food density prior; USDA reference weights differ from reality for ~80% of foods).
3. **Hidden / occluded fat & cooking method** — frying oil, sauces, dressings, dense vs. fluffy preparation.

**Depth only addresses stage 1.** It does nothing for stages 2 and 3, and independent SnapCalorie testing shows those blind spots **persist even with LiDAR**. So the realized gain is bounded by stages 2–3 no matter how good the volume estimate gets. Best supporting evidence (Nutrition5k RGB-D, 26.1% → 18.8% calorie MAE) came from a **fixed overhead depth camera on a rotating rig at known distance** — handheld iPhone LiDAR in the wild will do meaningfully worse.

This is **iOS-Pro-only** (LiDAR ships only on iPhone Pro models), so it can never be the universal path. It must be an **opt-in enhancement** with graceful fallback to the existing photo-only pipeline for non-Pro iPhones and the web client.

## Problem — what depth does and doesn't fix

A single photo carries no absolute scale: the model cannot tell a slider from a full-size burger without a cue. Monocular depth models (MiDaS, Depth Anything) predict only **relative** depth and **lack absolute scale**, so they don't solve this. Reference objects (a coin, a hand) recover scale but disrupt the capture UX. LiDAR/ARKit Depth is the only native way to get true metric scale **without** asking the user to stage the shot.

But scale only buys you **volume (stage 1)**. The remaining two stages are un-image-able regardless of sensor:

| Stage | What it is | Does depth/LiDAR fix it? |
|---|---|---|
| **1. Volume** | Physical space the food occupies | **Yes** — this is the entire value. Absolute metric scale is what a photo lacks. |
| **2. Mass (density prior)** | volume → grams; depends on per-food density | **No.** Still needs a density prior. USDA reference weights differ from reality for ~80% of foods. |
| **3. Hidden fat / cooking** | Frying oil, sauces, dressings, dry-vs-cooked | **No.** Invisible to any camera. SnapCalorie's own testing shows these errors persist with LiDAR. |

**Conclusion:** depth has the highest theoretical *ceiling* for the portion sub-problem specifically, but the realized end-to-end calorie gain is **capped by stages 2–3**, which the main build's clarification + cooking-method prior + USDA grounding levers address — and which depth leaves completely untouched.

### Evidence (from the research doc)

- **Nutrition5k RGB-D: calorie MAE 26.1% → 18.8%** — but with a *fixed overhead depth camera on a rotating rig at a known distance*, not handheld phone LiDAR. Real-world handheld gains are smaller. (research doc Part 2 lever G)
- Depth-based smartphone apps report ~12.7–14.8% **weight** error in controlled settings — again, not the same as casual one-handed capture of a real plate.
- **Phone LiDAR is coarse** — it's built for room/AR scale, not centimetre food detail — and **degrades on small/granular foods** (rice, nuts, cereal) where convex-hull volume smoothing overestimates packed mass.
- **Monocular depth (no LiDAR) predicts only relative depth and lacks absolute scale** — so the non-Pro fallback cannot replicate the metric-scale benefit; it's photo-only either way.
- SnapCalorie — the credible ~15% competitor and the strongest real-world depth user — **still relies on voice/scale hints for hidden oils**; LiDAR alone did not close the stage-3 gap for them.

## Conflict with current locked decisions

This proposal directly touches decisions the main brief locked, which is why it is carved out separately and needs sign-off:

- **The brief chose "no camera/capture UX changes up front"** (`calorie-accuracy.md` Decisions table). A depth-capture flow **is** that deferred capture-UX change — the brief said to surface such ideas as a *separate proposal*, not assume them. This is that proposal.
- **LiDAR is iPhone Pro-only.** It cannot be the universal path. Web has no depth sensor; base/Plus/SE iPhones and all Android-via-web have none either. So depth must be an **opt-in enhancement** layered on top of the existing pipeline, with **graceful fallback** to photo-only for every non-Pro client. The accuracy story for the majority of users stays the photo + clarification + USDA-grounding stack from the main build.
- **It does not displace the main build.** Depth is shortlist #8 ("revisit once the software levers plateau"). The honest sequencing is: ship and measure stages 2–3 levers first, *then* decide whether stage-1 capture is worth the cost.

## Technical sketch (non-binding)

The intent is to add a **volume signal as an extra hint**, not to replace the LLM or rebuild the pipeline.

1. **Capture (iOS Pro only):** alongside the existing photo, use **ARKit's Depth API / scene reconstruction** to capture a depth map (and optionally a coarse mesh) of the plate at capture time. Gate on `ARWorldTrackingConfiguration` scene-depth support; if unsupported, fall through to the normal photo capture with no UI difference.
2. **Volume estimate (on-device):** segment the food region and integrate the depth map against the plate plane to derive a rough volume (cm³). This is the part LiDAR uniquely enables. Expect noise on small/granular foods.
3. **Handoff into the existing analyze pipeline:** pass the volume (or a **volume-derived gram prior**) to `POST /meals/analyze` as an **extra signal/hint** in the request — a new optional field the server folds into the prompt context. The LLM still does identification and the final estimate; depth just constrains portion. No new model, no pipeline replacement.
4. **Stage 2 still needs a prior:** volume → mass requires a per-food **density prior**. This is the same density gap the USDA-grounding lever cares about; depth produces volume, but converting it to grams is not free.
5. **Stage 3 still needs the prompt:** hidden fat / cooking method is unchanged by depth — it still relies on the **clarification + cooking-method prior** from the main build. Depth and that prompt work are complementary, not substitutes.

Fallback contract: the new request field is optional; when absent (non-Pro iPhone, web, capture-time failure), the pipeline behaves exactly as today. No regression for the majority path.

## Effort vs. expected gain (honest)

| Dimension | Read |
|---|---|
| **Effort** | **High.** New iOS ARKit capture flow, on-device segmentation + volume integration, a new optional analyze-request field, prompt changes to consume the hint, and depth-aware eval fixtures. iOS-only — no web reuse. |
| **Reach** | **Narrow.** iPhone Pro models only; opt-in. The majority of users (non-Pro iOS, web) never touch it. |
| **Expected gain** | **High *ceiling* for portion/volume; bounded realized gain** because stages 2–3 are untouched and handheld LiDAR underperforms the rig-based benchmark numbers. Not an end-to-end accuracy fix. |
| **Risk** | Coarse on small/granular foods; capture friction if the depth step adds steps or failure modes; raises an expectation ("3D scanning!") the realized accuracy may not meet. |

### How it would be measured

Through the **same Stage-1 eval harness** as every other lever — report deltas, not vibes — with one addition: **fixtures would need depth captures** (depth map / mesh alongside the photo + ground-truth grams). That's a non-trivial fixture-set expansion, since the existing fixtures are metadata + photo only. The harness should isolate the **stage-1 (volume → gram-prior) delta** specifically, so we can see whether depth moves portion error without conflating it with the stage-2/3 levers already shipped. If the isolated stage-1 delta is small once the cheaper software levers are in, this proposal should be shelved.

## Open questions / decision needed from Zack

1. **Greenlight at all?** This is the deferred capture-UX change. Approve an opt-in iOS-Pro depth track, or keep it parked until the software levers (#1–#7) plateau as the shortlist recommends?
2. **Sequencing:** do depth work only *after* the stage-2/3 levers ship and are measured (so we know the bounded ceiling we're buying), or explore capture in parallel?
3. **Fixture investment:** are we willing to build a depth-capture fixture set (re-capturing weighed meals with an iPhone Pro) purely to measure a narrow-reach, iOS-only lever?
4. **Density prior ownership:** volume → mass needs a per-food density prior. Does that live with the USDA-grounding work, or does this proposal own it? (Without it, depth produces volume we can't fully cash in.)
5. **UX bar:** what capture-friction budget is acceptable for the Pro path before it violates the "keep capture-to-result fast" decision? If depth adds a noticeable step, is the bounded gain worth it?
6. **Expectation management:** if we ship "3D portion scanning," how do we avoid implying an end-to-end accuracy we can't deliver, given stages 2–3 remain?
