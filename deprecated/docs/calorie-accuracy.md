# Calorie & Macro Accuracy

> **Status:** Planning brief — approved decisions below. **Stage 0 is research**, not building. Hand to a research agent first, then a build agent.
> **Owner:** Zack
> **Primary goal:** Make AI **meal estimation** meaningfully more accurate.
> **Secondary goal:** Make the **calorie budget baseline** accurate by deriving real BMR/TDEE from Apple Health body stats (instead of the crude `1500 + steps×0.035`).

## The Problem

Our meal calorie/macro estimates are "best effort" and we want to do better. Today a single photo goes to Claude and comes back with a calorie + macro estimate. Portion size, hidden oils/fats, food density, and preparation method are all *guessed from one image*, which is where most of the error lives. We don't currently **measure** how wrong we are, so we can't iterate with confidence.

Separately, the calorie *budget* uses a fixed baseline (`baselineCalories = 1500 + dailySteps × 0.035`) that ignores the user's actual body — wrong for most people. We already read body mass, height, and active energy from Apple Health, so a real BMR/TDEE is within reach.

## Current State (ground truth — read before proposing changes)

The analyze pipeline is already fairly sophisticated. Build *on top of it*, don't replace it blindly.

- **Models:** image analysis → `claude-sonnet-4-6`; text-only → `claude-haiku-4-5-20251001`; edit → Haiku. (`api/src/routes/meals.ts:284,417,639`)
- **Structured output:** JSON schema (`MEAL_RESPONSE_SCHEMA`) with `output_config.format.json_schema`.
- **Item-level breakdown** already exists: the response can contain `items[]`, summed via `sumItems`.
- **Confidence + clarification** already exists: response includes `confidence` and `questions[]`, each with an `assumed` default. Two-phase flow: `POST /meals/analyze` → optional `POST /meals/confirm` (multi-turn, re-calls Claude with the user's answers).
- **Auto-save** when `confidence === 'high'` and no questions.
- **Macro-calorie consistency check** (`meals.ts:326`): if `P×4 + C×4 + F×9` exceeds stated calories by >15%, confidence is downgraded to `low` (skipped when the user supplied explicit values).
- **System prompt** (`api/src/lib/prompts.ts`) already embeds a USDA nutrition reference table.

So we already have: structured output, item decomposition, confidence gating, and a clarification loop. The accuracy work is about **using these better and measuring the result**, plus possibly grounding estimates in real nutrition data.

## Decisions (locked)

| Question | Decision |
|---|---|
| Biggest problem to fix | **Meal estimation** (the AI vision side) is primary. Budget baseline is a secondary track. |
| Model strategy | **Tiered:** Sonnet by default; escalate to **Opus** when confidence is low or the meal looks complex. Tune the threshold with the eval harness. |
| Latency/cost appetite | Willing to spend **more latency/cost** for accuracy (extra calls, bigger model, item-by-item). |
| Clarification | Willing to **lean harder on clarification** — but it must stay **smart and minimal**. Keep the core capture-to-result UX fast and easy; don't bury the user in questions. |
| Camera UX | **No camera/capture UX changes** chosen up front. (Research may surface portion-cue ideas; if so, present them as a separate proposal — don't assume them.) |
| Measurement & corrections | **Eval harness only.** Build an offline way to measure accuracy against known meals. **No user-facing correction UI** (preserves the "don't add correction flows that imply the AI was wrong" principle). |
| Budget baseline | Derive BMR/TDEE from **Apple Health body stats** (pulled automatically), fall back to the current formula when stats are missing. |

## Stage 0 — Research (do this FIRST, before any code)

Zack explicitly wants research into **how other AI calorie apps achieve accuracy** and **what levers exist beyond just the model**. Produce a short findings doc (`docs/calorie-accuracy-research.md`) covering:

**Competitor survey** — how do these get their numbers, and what's public about their accuracy?
- Cal AI, SnapCalorie (founded by ex-Google nutrition-AI researchers — notable accuracy claims), Foodvisor, MealAI, Lose It "Snap It", Yuka, etc.
- Specifically: do they use depth/LiDAR for portion volume? Reference objects? A nutrition database for grounding vs. free LLM estimation? Multi-image? User-confirmed portions?

**Technique survey** — candidate accuracy levers, with a rough effort/impact read on each:
- **Nutrition-DB grounding:** identify foods → look up canonical values (USDA FoodData Central, restaurant/branded nutrition) → estimate portions → compute. Likely the biggest structural lever; this is the "architecture change" Zack anticipated. Evaluate tool-use/retrieval vs. embedding a fuller local table.
- **Portion/volume estimation:** plate-size priors, reference objects, or **LiDAR/depth** on supported iPhones. High impact but implies capture/UX change — flag clearly.
- **Item-level decomposition** pushed further (we already have the scaffolding).
- **Cooking-method & density priors** (oil absorption, dry vs. cooked weight).
- **Restaurant/branded recognition** → pull published nutrition.
- **Confidence calibration** — is our `confidence` field well-calibrated against actual error? The eval harness answers this.
- **Multi-image / multi-angle** capture.

**Deliverable:** a ranked shortlist of approaches with effort vs. expected-accuracy-gain, feeding the build stage. **Pause for Zack's approval before building.**

## Eval Harness (Stage 1 — the foundation)

We can't improve what we can't measure. Build an offline harness before tuning anything.

- **Fixture set:** images + ground-truth nutrition. Sources of trustworthy truth: branded/packaged foods (nutrition label), restaurant items with published macros, and a few carefully weighed home meals. Start with ~20–40 fixtures spanning easy→hard.
- **Runner:** a script (suggest `api/evals/` or a top-level `evals/`) that pushes each fixture through the real analyze pipeline and records the estimate.
- **Metrics:** MAE and MAPE on calories and each macro; % of meals within ±X% of truth on calories; confidence-vs-error calibration.
- **Use:** A/B every prompt change, model change, and the tiered-escalation threshold. Report deltas, not vibes.
- **Internal only** — this is not a user-facing feature, so it does not touch the analytics non-goal.

## Build Tracks (after research + harness)

**Track A — Meal estimation (primary):**
1. Tiered model escalation (Sonnet → Opus on low confidence / complexity), threshold tuned via harness.
2. Prompt + schema improvements driven by harness results.
3. Smarter, fewer clarification questions — ask only when they'll actually change the answer; keep UX fast.
4. **(Pending research)** Nutrition-DB grounding / agentic lookup, if research ranks it worth the architecture change.

**Track B — Budget baseline (secondary, can run in parallel):**
1. Replace the fixed `1500` BMR with **Mifflin-St Jeor** (or comparable) computed from weight, height, age, sex.
2. Pull those stats from Apple Health automatically: `HealthKitService` already reads body mass & height; add `HKCharacteristicType` date-of-birth + biological sex. Fall back to the current formula when any stat is missing.
3. Combine BMR with **actual active energy** from Health (we already read `activeKcal`) rather than the steps proxy, where available.
4. Keep all user-facing displays rounded and casual ("about 450 cal"). Accuracy improves under the hood; warmth/rounding stays.
5. Touches: `api/src/lib/calories.ts`, `mcp/src/lib/calories.ts` (duplicated — update both), `ios/.../Utilities/CalorieCalculator.swift`, `ios/.../Services/BudgetService.swift`, `StepsService.swift`.

## Ethos Alignment

The ethos (`ethos.md`) was already evolved to accommodate this project — these changes have **landed**, not pending. Build within them:

- **"Good Enough Beats Precise":** `ethos.md` now frames this as a rule about *presentation* (round numbers, casual copy, no implication the user must fix the AI) that is **explicitly not an excuse to stop improving the engine**. Pursuing real accuracy via offline evaluation + better models is now called out as how we *earn* the right to present round numbers.
- **No user-facing corrections:** The *Warmth* principle allows **collaborative refinement** ("make it a large") but never a "the app was wrong" correction flow. This project adds **no user-facing correction UI** — the eval harness is internal.
- **Server-side nutrition grounding is permitted:** `ethos.md` keeps the ban on *manual* food-data entry (search / barcode / gram-level input by the user) but explicitly allows the AI grounding its **own** estimate in nutrition data server-side — invisible to the user, no capture friction. Pursue this if research recommends it.
- **Body stats from Apple Health:** Personalization is allowed (config is normal in the ethos now) but must stay invisible by default. Pull body stats automatically from Health; fall back to a single optional prompt only when Health has no data — never a required onboarding wall.
- **"No Analytics Dashboards" non-goal:** **Untouched.** The eval harness is internal developer tooling, explicitly not a user-facing analytics surface.

## Open Questions / Notes

- The macro-calorie consistency heuristic (`meals.ts:326`) is a crude accuracy guardrail — the eval harness should validate whether the 15% threshold is right.
- Tiered escalation adds latency on the low-confidence path; confirm that's acceptable since it only triggers when we'd otherwise be unsure.
- Decide where the eval fixture images live (repo vs. external) given size; small set can be committed.
- Body-stats / TDEE work overlaps the Workouts/Health project — coordinate the HealthKit characteristic reads so we don't request permissions twice.
