# Calorie & Macro Accuracy — Stage 0 Research Findings

> **Status:** Research findings (Stage 0 of `docs/calorie-accuracy.md`). **No code yet.** This feeds the build stage — **pause for Zack's approval before building.**
> **Owner:** Zack
> **Question:** How do AI calorie/macro apps achieve accuracy, and what technical levers exist beyond the LLM model? Where should Eater invest?

## TL;DR — what the research says

1. **Food *identification* is effectively solved (>90% top-1). Portion / volume→mass estimation is the dominant, still-open error source — roughly half of all error in image-based dietary assessment.** Every layer of the literature agrees on this. Eater's accuracy ceiling is set by portion estimation, not by recognizing what the food is.
2. **A single photo through a frontier LLM lands at ~26–37% MAPE on calories**, and models **systematically *under*estimate*, with error growing as portions get larger** and as fat/oil is hidden (sauces, frying, dense foods). This is Eater's current baseline behaviour.
3. **The biggest *software-only* lever is information, not model size.** Giving the model item/portion/ingredient context moved energy R² from 0.591 → 0.941 in one study — a far bigger gain than swapping models. This directly validates the brief's "lean harder on (smart, minimal) clarification."
4. **Nutrition-DB grounding is the biggest *structural* lever** and is the "architecture change" the brief anticipated: identify foods → look up canonical per-gram values (USDA FoodData Central, **CC0/free**) → multiply by estimated grams. Grounded pipelines report large MAE reductions vs. free-form LLM estimation. It fixes the *per-gram* numbers; it does **not** fix portion estimation.
5. **Depth/LiDAR helps the *volume* sub-problem but is not a calorie-accuracy silver bullet.** It fixes the one thing a photo fundamentally can't — absolute metric scale — which is why it has the highest *ceiling* for portion estimation (Nutrition5k RGB-D cut calorie error 26.1% → 18.8%, but that was a *fixed overhead depth camera on a rig*, not handheld phone LiDAR). It does **nothing** for the two downstream error stages — density (volume→mass) and hidden fat/cooking — which independent reviews confirm remain blind spots *even with* LiDAR. It's iOS-Pro-only, coarse on small/granular foods, high-effort, and **implies a capture/UX change the brief deferred** — so it's a separate future proposal, not part of this build.
6. **Don't trust the model's self-reported `confidence`** — LLM verbalized confidence is consistently overconfident/miscalibrated. Derive confidence from agreement across multiple samples instead. The eval harness should check calibration directly.
7. **Cal AI's "90% accuracy" is unvalidated marketing** (its real pipeline is multi-LLM + RAG, not LiDAR). **SnapCalorie's ~15%** is the credible competitor figure and traces to Google's **Nutrition5k** academic work (16.5% calorie MAPE) — achieved with **depth + a USDA-grounded DB**, exactly the two levers above.

**The headline for Eater:** the brief's instincts are right. Without changing capture UX, the highest-leverage moves are (a) **collect more information** (smarter clarification + two-step "estimate grams → compute" prompting) and (b) **ground per-gram values in USDA data server-side**. Build the **eval harness first** so each change is measured, not vibed. Tiered Sonnet→Opus is worth testing but the evidence says prompt/information beats model size.

---

## Decisions (locked after research)

| Question | Decision | Implication |
|---|---|---|
| USDA grounding scope (lever #3) | **Local table first** | Curate a top-N common-foods table (server-side, embedded/hosted), prove value via the harness, escalate to full FDC API retrieval only if the deltas justify it. Lighter first step. |
| Confidence handling (lever #5) | **Multi-sample on uncertain meals** | When a meal looks uncertain, sample the model N times and use agreement across samples as the confidence signal (N× cost on those meals only). Matches the brief's latency/cost appetite; harness validates calibration. |
| Depth/LiDAR (lever #8) | **Write up as a separate proposal; cleared to build** | Zack is fine including a depth track, but flagged (correctly) that the LiDAR "fix" was overstated — it only addresses the *volume* stage, not density or hidden fat. To be specced in its own doc, not this build. |
| Eval fixtures (lever #0) | **Metadata only, images external** | Commit ground-truth metadata + references; keep fixture images in external storage. Keeps the repo light; harness fetches images at run time. |

---

## Method & trust notes (read before citing numbers)

- **Source base:** ~8 parallel research sweeps, 130+ distinct sources (peer-reviewed papers, vendor docs, journalism, App Store listings). Full URL appendix at the end.
- **Environment caveat:** `WebFetch` was blocked (HTTP 403) on essentially every scholarly host in the research sandbox (arXiv, CVF, PMC, Nature, MDPI, JMIR), so most numbers come from **search-engine extractive summaries of the primary sources**, not first-hand PDF reads. Figures cross-corroborated across multiple independent searches are marked high-confidence; single-source numbers (especially 2025–2026 preprints and vendor claims) should be verified against the original PDF before being quoted as authoritative.
- **Fabricated sources excluded:** Research surfaced a coordinated SEO/content-farm cluster (a fake product **"PlateLens"** + a bogus **"Dietary Assessment Initiative"** and several mutually-citing 2026 "review" sites: `calorie-trackers.com`, `appstested.com`, `bestapprankings.com`, `nutrition-research-review.com`, `ai-food-tracker.com`, `calorietrackerlab.com`) claiming implausible ±1.1–1.9% accuracy — an order of magnitude better than any real peer-reviewed result, with no PubMed/DOI record. **Three separate research agents independently flagged this cluster.** All figures from it are excluded; do not cite them.
- **Metric hygiene:** MAE-as-%-of-mean ("PMAE", used by Nutrition5k and most depth papers) and MAPE (per-item, used by LLM studies) are **not interchangeable**. Net signed % differences (e.g. "+0.1% energy") hide per-meal error that cancels out — the honest dispersion metric is mean *absolute* % error.

---

## Part 1 — Competitor survey

How each app actually derives its numbers, and what's credible about its accuracy.

| App | Pipeline | Depth/volume? | DB grounding? | User confirms? | Accuracy (and how credible) |
|---|---|---|---|---|---|
| **SnapCalorie** | Custom CV (Nutrition5k lineage) + depth; LLM only for the advice chatbot | **Yes** — iPhone LiDAR portion volume (core differentiator) | Yes — USDA, 500k+ foods | Yes, editable + voice/scale hints | **~15% cal error (vendor)**, traces to Nutrition5k's 16.5% academic figure. Credible but best-case (needs LiDAR + voice hints for hidden oils). |
| **Cal AI** | **Multi-LLM (OpenAI + Anthropic) + RAG** over scraped food data; monocular portion guess | **No** (marketing implies "depth sensor"; founder describes models, not LiDAR) | RAG over open datasets; reportedly **no hard DB cross-check safety net** | Yes (photo/barcode/text) | **"~90%" is unvalidated marketing**; its own ToS disclaims accuracy. Independent tests: ~10–15% off on single foods, **30–50% off on mixed meals**. Acquired by MyFitnessPal (2026). |
| **MyFitnessPal "Meal Scan"** | Powered by **Passio** Nutrition-AI (CV) | Via Passio (needs dual-wide camera) | Yes — ~14M-food DB (heavily crowdsourced; Nutritionix-licensed branded) | **Yes, required** | DB quality mixed: independent sampling reports ~23% entry-error rates on crowdsourced foods. |
| **Lose It! "Snap It"** | 2D CV classifier → ranked candidate list | No | Yes — Lose It! DB | **Yes** — user picks from candidates | Vendor-reported ~87% top-1 / 97% top-5 (recognition, not calorie accuracy). |
| **Foodvisor** | CV recognition (photo/voice/text/barcode) | No | Own DB + US DB | Yes | Independent (JMIR, 185 imgs): **46.2% top-1** recognition — far below the "87%" in blogs. |
| **Calorie Mama / Azumio** | Deep-learning CV classifier (100k+ foods), API/SDK | No | DB lookup | Recommended | Independent (JMIR): accurate for only 11/30 nutrients image-only; systematic energy underestimation until manually adjusted. |
| **Passio (SDK)** | On-device CV, 2.5M+ items; barcode + label OCR | **Yes** — stereo (dual-wide camera required) | Yes | SDK-dependent | Powers MFP Meal Scan; no independent accuracy figure found. |
| **LogMeal (API)** | Multi-level CV (food group → 1,300+ dishes → ingredients) | Yes — RGB/depth volume endpoints | Dietitian-curated DB | **Yes — confirmation workflow** | First-party; confirmation step materially improves accuracy. |
| **FatSecret (API)** | Image recognition + portion + NLP | Estimates portion | 2.3M+ foods, 56 countries | — | Vendor docs only; no independent figure. |
| **Yuka** | **Barcode only — not photo/plate recognition** | No | Open Food Facts + brand data (~4M) | n/a | Scores packaged food (60% nutrition / 30% additives / 10% organic); dietitians criticize additive penalties as oversimplified. |
| **Nutritionix** | **NLP + DB (not image)** — parses text meal descriptions | No | ~1.9M foods (USDA-derived + RD-verified) | — | The branded-DB source MyFitnessPal licenses. |
| **Cronometer** | Manual/barcode; **quality-floor DB strategy** | No | Lab-analyzed NCCDB + USDA; flags crowdsourced entries | Manual | ~±3.5% calorie accuracy by grounding on lab data and *avoiding* heavy crowdsourcing. The "quality over size" model. |

**Competitor takeaways for Eater:**
- The credible-accuracy players **don't trust the vision model for the final number** — they ground it in a canonical/lab DB and treat AI vision as an input-convenience layer (SnapCalorie, Cronometer). The viral players that skip the DB safety net (Cal AI) have poor mixed-meal accuracy. This is the single clearest competitive signal.
- **Every credible system requires user confirmation** of food and portion. Eater's clarification loop is the right instinct; the evidence says it's load-bearing, not optional polish.
- Real differentiated accuracy comes from **(1) grounding portion in real depth/scale** and **(2) cross-checking against a verified DB**. Eater can pursue #2 server-side now; #1 is the deferred LiDAR path.

---

## Part 2 — Technique survey

### A. Nutrition-DB grounding (the structural lever)

- **The pattern:** identify foods → retrieve canonical **per-100g** values from a DB → estimate portion grams → `macros = grams × value/100`. This grounds the LLM's *weakest* output (absolute per-gram numbers) while leaving portion estimation (the genuinely hard vision problem) to the model.
- **Evidence it works:** DietAI24 (MLLM + RAG over USDA FNDDS) reported **63–83% MAE reductions** vs. commercial apps; NutriRAG lifted food-ID micro-F1 73.8 → 82.2; NutriBench showed RAG improved accuracy and answer-rate, especially for weaker models. Grounding lowers fabrication (one cited RAG result: hallucinated values 21% → 4.5%).
- **Best data source:** **USDA FoodData Central** — public domain (**CC0**, free, mirrorable), per-100g basis, ~300k+ foods (Foundation = lab-analyzed; Branded = label data; FNDDS = survey). Free API key, 1,000 req/hr. Supplement branded/barcoded items with **Open Food Facts** (ODbL, free, ~4M products). Paid APIs (Nutritionix ~$1,850+/mo, FatSecret, Edamam) only if restaurant/branded gaps justify cost — and note **Edamam's caching restrictions make it a poor fit** for a persisted server-side store.
- **Architecture choice — RAG/tool-call vs. static in-prompt table:** retrieve at query time rather than embedding a static table. A 300k-food DB can't fit in context, goes stale, and bloats every call; tool-calling retrieves only the few relevant foods (RAG-MCP: 3× tool-selection accuracy, >50% fewer prompt tokens). Trade-off: adds latency and a food→DB matching step that can itself mis-match. **Eater already embeds a USDA reference table in the prompt** (`api/src/lib/prompts.ts`) — the upgrade is a retrieval/tool-call step against FDC.
- **Effort:** High (new retrieval service, food→FDC matching, portion-grams handoff). **Impact:** High on absolute macro values; **zero on portion error.**
- **Ethos:** explicitly permitted — server-side grounding of the AI's *own* estimate is allowed; the ban is only on *manual* user food-data entry.

### B. Information collection — clarification & prompting (the cheapest big win)

- **Information beats model size.** Adding ingredient/portion context moved ChatGPT-4o energy **R² 0.591 → 0.941**; ChatGPT-5 error fell monotonically as descriptors → ingredient amounts were added. This is the strongest signal in the whole literature and directly supports the brief's "lean harder on smart, minimal clarification."
- **Two-step prompting:** "identify items → estimate grams → compute nutrients (per-100g × grams)" beat one-step direct prompting on Nutrition5k MAE across GPT-4o and Gemini. Eater already has `items[]` scaffolding (`sumItems`); the change is making the model **estimate grams per item first, then compute** rather than emitting calories directly.
- **Chain-of-thought:** top NutriBench result was GPT-4o + CoT (66.8% within ±7.5g carbs). CoT + good prompting on a *small* model beat a naive prompt on a big one.
- **Context modifiers:** expert-persona and food-list context cut calorie MAE ~75 kcal in one benchmark; few-shot was the weakest modifier.
- **Effort:** Low–Medium (prompt + schema changes, one extra clarification turn). **Impact:** High. **This is the recommended first build lever after the harness.**

### C. Tiered model escalation (Sonnet → Opus)

- **Mixed evidence.** Bigger clearly helps on nutrition *knowledge* (GPT-4o 82% vs mini 70% on dietitian exams), but on *photo macro estimation* the size benefit is task-dependent and sometimes erased by prompting (mini+CoT beat 4o+base). Fine-tuned small models even beat frontier models on Nutrition5k.
- **Implication:** worth implementing the escalation hook (low confidence / complexity → Opus) **but tune the threshold with the harness and don't expect model size alone to be the win.** Prompt + information matter more.
- **Effort:** Medium. **Impact:** Modest/uncertain — measure it.

### D. Confidence calibration

- **LLM self-reported confidence is broadly overconfident and miscalibrated** (high confidence on wrong answers), across model sizes; even frontier models show Brier ~0.15–0.20 in calibration tests. **No food-specific calibration study exists.**
- **Better signal:** sample N completions and use **agreement across samples** (self-consistency) as the uncertainty estimate; hybrid verbalized+agreement reaches near-optimal calibration with few samples.
- **Implication:** Eater's `confidence` field shouldn't be trusted as an error proxy as-is. The harness should **measure confidence-vs-actual-error calibration directly** (the brief already calls for this), and consider deriving confidence from multi-sample agreement.
- **Effort:** Medium (N-sample sampling adds cost/latency). **Impact:** Medium — better gating of the auto-save and clarification thresholds.

### E. Hidden-fat / cooking-method priors

- **The dominant LLM bias is systematic underestimation that worsens for big portions and hidden fat.** Frying loads invisible oil (fries 0.2% → ~14% fat; chips up to 40%; oil ~920 kcal/100g). Cooked vs. dry confusion can ~2.5× implied mass (rice/pasta). Diners underestimate restaurant calories 20–40% from non-visible cooking fats.
- **Implication:** a cheap, targeted "any added oil / sauce / cooking method?" clarification (or a small upward prior for fried/restaurant dishes) attacks the single biggest LLM bias. Folds into lever B.
- **Effort:** Low. **Impact:** Medium-High on exactly the meals Eater currently gets most wrong.

### F. Macro–calorie (Atwater 4/4/9) consistency guardrail

- **Eater already has this** (`meals.ts` downgrades confidence if `P×4 + C×4 + F×9` exceeds stated calories by >15%). Atwater is a valid sanity check but a **rough average** — true metabolizable energy can vary ~11% (fiber/alcohol/matrix). So a tolerance band (not equality) is correct; **the harness should validate whether 15% is the right threshold.** No published work uses 4/4/9 as an LLM-output validator — it's a sound but unstudied application.
- **Effort:** Trivial (threshold tuning). **Impact:** Low-Medium (guardrail quality).

### G. Portion/volume capture — depth/LiDAR, reference objects, multi-image (deferred)

> **Reality check on LiDAR (it's narrower than it sounds):** calorie error has three stages — **volume → mass (density) → hidden fat/cooking**. Depth only addresses stage 1. The cited Nutrition5k gain (26.1%→18.8%) used a *fixed overhead depth camera on a rotating rig at known distance*, not handheld iPhone LiDAR in the wild, so real-world gains are smaller. Phone LiDAR is coarse (built for room/AR scale) and degrades on small/granular foods (rice, nuts). Crucially, independent SnapCalorie testing shows hidden-oil/dense-food/beverage errors **persist even with LiDAR**. So LiDAR genuinely fixes the one thing a photo can't (absolute metric scale → volume) and has the highest *ceiling* for the portion sub-problem, but it is **not** an end-to-end calorie-accuracy silver bullet.

- **This is the real bottleneck (~50% of total error), and the only proven way to move the *volume* part is recovering real-world scale:**
  - **Depth/RGB-D:** Nutrition5k 26.1% → 18.8% calorie MAE; depth apps hit ~12.7–14.8% weight error. iPhone Pro LiDAR + ARKit Depth API is the native hook.
  - **Reference objects:** fiducial marker cut plate-scale error 10.73% → 6.68% MAPE; hand-as-reference got 80% within ±25% (vs 29% for household measures) — but disrupts UX.
  - **Multi-image / 3D reconstruction:** stereo/NeRF/Gaussian-splat methods reach single-digit volume MAPE, but require multi-angle capture.
  - **Monocular depth (MiDaS/Depth Anything):** predicts *relative* depth but **lacks absolute scale** — the core blocker for single-photo volume. This is why a photo-only LLM inherits an unsolvable scale ambiguity.
- **Why it's deferred:** the brief locked **"no camera/capture UX changes up front,"** and this is iOS-Pro-only + high-effort. **Flag as a separate future proposal** with the strongest theoretical ceiling — do not fold into this build.
- **Even with perfect volume,** two un-image-able error stages remain — density prior (volume→mass; USDA weights differ for 80% of foods) and cooking-method effects — which bound achievable photo accuracy regardless.

---

## Part 3 — Budget baseline (Track B): BMR/TDEE from Apple Health

Secondary track from the brief; research is unambiguous here.

- **Replace `1500 + steps×0.035` with Mifflin-St Jeor** — the modern standard, within ±10% of measured RMR for **~82% of non-obese adults**:
  - Men: `BMR = 10·W(kg) + 6.25·H(cm) − 5·age + 5`
  - Women: `BMR = 10·W + 6.25·H − 5·age − 161`
- **Use Katch-McArdle** (`370 + 21.6·LBM`) **only if** body-fat % is available; better for lean/muscular users. HealthKit *does* expose `bodyFatPercentage`/`leanBodyMass`, but most users won't have it — treat as optional.
- **Avoid the double-counting trap (the #1 pitfall):** never add step-derived calories on top of HealthKit `activeEnergyBurned`, and never `BMR × activity-multiplier + activeEnergy`. Pick **one** activity source. Best practice: **basal energy + measured active energy** (a ~sedentary baseline). Eater's current formula risks double-counting steps + Strava/Health burns.
- **HealthKit specifics:** `bodyMass`/`height` are quantity samples; **sex + date-of-birth are `HKCharacteristicType`** read without a query — **but require granted read permission and cannot be silently obtained** (the user must have entered them in Health *and* approved the read). **Always keep an in-app fallback** to collect sex/age, and fall back to the current formula when any stat is missing (matches the brief + ethos "no required onboarding wall"). Apple also computes `basalEnergyBurned` itself (profile-derived, no Watch needed) — Eater could read it directly instead of re-deriving BMR.
- **Future option:** MacroFactor-style **adaptive TDEE** — reverse-calculate expenditure from the weight-trend vs. logged-intake energy balance, updated weekly. Higher accuracy than any static formula but needs regular weight logging; defer until there's enough meal+weight history.
- **Effort:** Medium (formula + HealthKit characteristic reads + fallback). **Impact:** High correctness win; **Touches** `api/src/lib/calories.ts`, `mcp/src/lib/calories.ts` (duplicated — update both), and the iOS `CalorieCalculator`/`BudgetService`/`StepsService`.

---

## Part 4 — Ranked shortlist (effort vs. expected accuracy gain)

Ordered for Eater specifically, honoring the brief's locked decisions (eval-harness-only, no capture-UX changes, lean on smart/minimal clarification, willing to spend latency/cost).

| # | Lever | Effort | Expected gain | Notes |
|---|---|---|---|---|
| **0** | **Eval harness** (Stage 1) | Med | *Enabling* | Prerequisite — can't measure any gain below without it. 20–40 fixtures (branded labels, restaurant published macros, weighed home meals); **metadata committed, images external** (locked); MAE/MAPE + within-±X% + confidence calibration. |
| **1** | **Smarter clarification + two-step "estimate grams → compute" + CoT** | Low–Med | **High** | The cheapest big win. Information > model size (R² 0.591→0.941). Builds on existing `items[]`/clarification scaffolding. Keep questions minimal. |
| **2** | **Hidden-fat / cooking-method prompt prior** | Low | Med–High | Attacks the dominant systematic underestimation; folds into #1. |
| **3** | **USDA grounding — local table first** *(locked)* | Med | **High** (per-gram) | The structural "architecture change." Start with a curated top-N common-foods table (CC0/free), escalate to full FDC API retrieval only if harness deltas justify it. Fixes absolute macros, not portion. |
| **4** | **BMR/TDEE from Apple Health (Track B)** | Med | High (budget correctness) | Independent of meal estimation; can run in parallel. Mifflin-St Jeor + avoid double-counting. |
| **5** | **Confidence via multi-sample agreement** *(locked)* | Med | Med | Sample N times on uncertain meals, use agreement as the signal; stop trusting the model's stated `confidence`. Gate auto-save/clarification on measured calibration. |
| **6** | **Tiered Sonnet → Opus escalation** | Med | Modest/uncertain | Implement the hook, tune threshold via harness; evidence says prompt/info matters more than tier. |
| **7** | **Atwater 15% guardrail threshold tuning** | Trivial | Low–Med | Validate the existing 15% against harness data. |
| **8** | **Depth/LiDAR portion capture** *(separate proposal, cleared to build)* | High | **High ceiling for *volume* only** | Fixes absolute metric scale (the one thing a photo can't), but **not** density or hidden-fat errors — not an end-to-end silver bullet. iOS-Pro-only. To be specced in its own doc. |

**Recommended sequence:** Build **#0 (harness)** → land **#1–#2 (prompting/clarification, measured against the harness)** as the fast win → evaluate **#3 (USDA grounding)** and **#5–#7** with real deltas → run **#4 (budget baseline)** in parallel → revisit **#8 (depth)** as a separate proposal once the software levers plateau.

---

## Next steps (open questions resolved — see Decisions table)

All four Stage-0 open questions are now decided (USDA local-table-first, multi-sample confidence, depth as a separate proposal, metadata-only fixtures). Remaining items before/while building:

1. **Write the depth/LiDAR proposal** in its own doc (`docs/calorie-accuracy-depth.md`) — scope it honestly as a *volume*-stage improvement, not an end-to-end accuracy fix; iOS-Pro-only, opt-in capture.
2. **Curate the top-N food table** for the local-grounding step — decide N and the source extract (USDA Foundation + FNDDS are the lab/survey tiers worth seeding from).
3. **Define the multi-sample policy** — what "uncertain" triggers N samples, what N is, and how agreement maps to the `confidence` field.
4. **Build the eval harness first** (Stage 1) — it gates the measured rollout of every lever above.

---

## Source appendix

Cross-corroborated, high-weight sources (full per-topic URL lists are in the research-agent transcripts).

**Academic — estimation accuracy & datasets**
- Nutrition5k (Thames et al., CVPR 2021): https://arxiv.org/abs/2103.03375 · https://github.com/google-research-datasets/Nutrition5k
- im2Calories (Myers et al., ICCV 2015): https://www.cv-foundation.org/openaccess/content_iccv_2015/papers/Meyers_Im2Calories_Towards_an_ICCV_2015_paper.pdf
- Food2K: https://arxiv.org/abs/2103.16107 · Food-101: https://huggingface.co/datasets/ethz/food101
- 3 LLMs (GPT-4o/Claude/Gemini) accuracy: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12513282/
- ChatGPT-4 nutrient estimation: https://www.mdpi.com/2072-6643/17/4/607
- DietAI24 (MLLM+RAG): https://www.nature.com/articles/s43856-025-01159-0
- NutriBench: https://arxiv.org/abs/2407.12843 · ACETADA context benchmark: https://arxiv.org/abs/2507.07048
- DPF-Nutrition: https://arxiv.org/abs/2310.11702 · Depth domain adaptation: https://arxiv.org/abs/2208.12153
- Two-step nutritionist-inspired prompting (CVPRW 2025): https://openaccess.thecvf.com/content/CVPR2025W/MTF/papers/Khlaisamniang_Decomposing_Food_Images_for_Better_Nutrition_Analysis_A_Nutritionist-Inspired_Two-Step_CVPRW_2025_paper.pdf
- Surveys: https://www.jmir.org/2024/1/e51432/ · https://www.tandfonline.com/doi/full/10.1080/07853890.2023.2273497 · portion survey https://arxiv.org/abs/2602.05078

**Portion / volume / cooking**
- Depth volume quantification: https://pmc.ncbi.nlm.nih.gov/articles/PMC7142738/ · depth smartphone MAE: https://mhealth.jmir.org/2020/3/e15294/
- Fiducial marker scale: https://pmc.ncbi.nlm.nih.gov/articles/PMC8115205/ · hand reference: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4976119/
- ARKit Depth: https://developer.apple.com/augmented-reality/arkit/ · density/USDA weights: https://pmc.ncbi.nlm.nih.gov/articles/PMC6115952/

**Nutrition databases**
- USDA FoodData Central: https://fdc.nal.usda.gov/ · API guide (CC0, rate limits): https://fdc.nal.usda.gov/api-guide/
- Open Food Facts: https://world.openfoodfacts.org/ · Nutritionix: https://www.nutritionix.com/api · FatSecret: https://platform.fatsecret.com/platform-api · Edamam licensing: https://www.edamam.com/data-licensing/

**LLM calibration & technique**
- Confidence calibration: https://www.nature.com/articles/s44355-026-00053-3 · https://arxiv.org/html/2406.03441v1
- Atwater system: https://en.wikipedia.org/wiki/Atwater_system · RAG-MCP: https://arxiv.org/html/2505.03275v1
- Structured outputs: https://openai.com/index/introducing-structured-outputs-in-the-api/

**Competitors**
- SnapCalorie: https://www.snapcalorie.com/faq.html · https://techcrunch.com/2023/06/26/snapcalorie-computer-vision-health-app-raises-3m/
- Cal AI pipeline: https://techcrunch.com/2025/03/16/photo-calorie-app-cal-ai-downloaded-over-a-million-times-was-built-by-two-teenagers/ · https://www.cnbc.com/2025/09/06/cal-ai-how-a-teenage-ceo-built-a-fast-growing-calorie-tracking-app.html · ToS disclaimer: https://www.calai.app/tos
- MFP Meal Scan / Passio: https://support.myfitnesspal.com/hc/en-us/articles/360045761612-Meal-Scan-FAQ · https://github.com/Passiolife/Passio-Nutrition-AI-iOS-SDK-Distribution
- Lose It Snap It: https://developer.nvidia.com/blog/lose-its-new-food-recognition-app-counts-calories/
- Foodvisor/Calorie Mama independent (JMIR): https://formative.jmir.org/2020/12/e15602/ · https://formative.jmir.org/2022/1/e31875
- LogMeal: https://docs.logmeal.com/docs/guides-essential-concepts-recognition-capabilities · Cronometer DB: https://support.cronometer.com/hc/en-us/articles/360018239472-Data-Sources · Yuka/NPR: https://www.npr.org/2025/05/26/nx-s1-5391915/phone-apps-food-nutrition-health

**BMR / TDEE**
- Mifflin-St Jeor (AJCN 1990): https://www.sciencedirect.com/science/article/abs/pii/S0002916523166986 · Frankenfield review: https://www.jandonline.org/article/S0002-8223(05)00149-5/abstract
- Athlete equations meta-analysis: https://link.springer.com/article/10.1007/s40279-023-01896-z
- HealthKit characteristics: https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data · basal energy: https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/basalenergyburned
- MacroFactor adaptive TDEE: https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/

> **Excluded as fabricated (do NOT cite):** PlateLens, "Dietary Assessment Initiative" (dietaryassessmentinitiative.org), calorie-trackers.com, appstested.com, bestapprankings.com, nutrition-research-review.com, ai-food-tracker.com, calorietrackerlab.com — mutually-citing content-farm cluster with implausible ±1–2% accuracy claims and no verifiable provenance.
