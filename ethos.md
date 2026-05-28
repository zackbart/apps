<ethos>

# Eater — Ethos

## Why This Exists

### The problem

Tracking what you eat should be effortless, but existing calorie trackers — MyFitnessPal, Lose It, Cronometer — demand manual data entry, barcode scanning, and searching through massive food databases. That friction kills consistency. Most people try for a week, get annoyed, and quit. The data they'd get is precise, but precision they never enter is worth nothing.

The second problem is emotional. Calorie tracking often feels anxious and judgmental — red numbers, stern warnings, guilt. That framing has a well-documented association with disordered eating. Tracking should feel like a warm companion helping you understand what you eat, not a scale passing judgment.

### Origin

The bet: AI vision can now handle the hard part. Snap a photo of your meal, get a reasonable calorie and macro estimate, and move on. The numbers don't need to be perfect — they need to be good enough to build awareness, and the process needs to be so easy that you actually do it every day. That capability is what makes Eater make sense now in a way it wouldn't have a few years ago.

### What failed before

- **Traditional trackers (MyFitnessPal, Lose It, Cronometer):** Manual entry and database search are too much friction for someone who isn't already obsessed. Consistency collapses within days.
- **Tracking nothing:** The alternative most people land on — no awareness at all.

### How this is different

Eater is feature-light by design. Its value is that it does *less* than other trackers: one photo, one estimate, done. The differentiation isn't a longer feature list — it's the deliberate refusal to add friction, and a warm, judgment-free emotional posture that incumbents don't even attempt. The moment Eater feels like MyFitnessPal, it has lost.

## Who It's For

### The Casual Health-Conscious Eater

**Role:** Someone who cares about eating well but doesn't want to obsess over it.
**Context:** Busy life, a mix of home-cooked and restaurant meals, a general sense of "healthy" but not deep nutritional knowledge. Lives in the Apple ecosystem. Not training for a competition — just wants to be more aware. Increasingly also wants to *see* their activity and set simple, self-authored workout intentions for the days ahead.
**Core need:** A rough daily picture of calories, macros, and activity with near-zero effort.
**Frustration without this:** Either tracks nothing (no awareness) or tries a traditional tracker, drowns in data entry, and abandons it within days.

### Not for

- **The serious tracker / athlete / nutritionist:** Someone who wants gram-level precision, micronutrient breakdowns, training programs with sets and reps, or data to optimize performance. Eater will always feel too light for them — and that's intentional. They should use Cronometer, MacroFactor, or a dedicated training app.
- **The Android / non-Apple user:** Eater is built on HealthKit and the Apple ecosystem. There is no Android plan. They should look elsewhere.

## What Success Looks Like

- Users log meals consistently — not just the first week, but as an ongoing habit — because the friction is low enough to sustain.
- Opening the app is a neutral-to-positive experience, never a dreaded one. Users feel understood, not judged.
- Someone who's never tracked food can take a photo and understand what they ate in under 10 seconds, with no tutorial and no setup.
- A user gets the full daily picture — eaten vs. burned — without leaving the app or doing math.

## Scope

### In scope — must be excellent

- **Photo-based meal logging with AI analysis** — the core loop. Snap, estimate, done.
- **A clear daily calorie and macro snapshot** — today's picture at a glance, no analysis required.
- **Activity and burn awareness from Apple Health** — completing the eaten-vs-burned picture, including seeing past workouts and setting simple intentions for upcoming ones.
- **A calorie budget that adapts** to the user's body and daily activity, so the daily number is meaningfully theirs.

### Where this stops

- **Full workout/training programming** (exercises, sets, reps, periodized plans): reasonable adjacent territory, but that's a fitness app, not Eater. Eater does light, self-authored scheduling only.
- **Medical or clinical nutrition:** Eater is for everyday awareness, not diagnosis, therapy, or clinical accuracy.
- **Non-Apple platforms:** Android and other ecosystems are outside the line.

### Platform scope

- **Primary platform:** iOS — the native app is the daily driver for photo capture and logging, and the only home for HealthKit-driven features.
- **Secondary surface:** Web — covers the core loop, history, and settings for desktop use. It is not full parity: iOS-native capabilities (HealthKit reads, workout features) have no web equivalent, by design.
- **Key clarification:** Both platforms share the same API and data. iOS reads Firestore directly for speed; web goes through the API.

## Constraints

Real-world limits shaping every decision. If these change, the calculus changes.

- **Team:** Solo maintainer, built as a nights-and-weekends side project. Favor simple, low-maintenance solutions over anything that assumes a team or ops function.
- **Money — infra:** Firebase Spark (free) tier. No native Firestore TTL, limited quotas, no paid infrastructure budget. This already shapes patterns like the MCP OAuth store's opportunistic cleanup sweep.
- **Money — AI:** Every meal analysis costs Anthropic API money out of pocket. A real budget line that constrains model choice and any accuracy work (e.g., tiered escalation, extra calls).
- **Tech:** Locked to the Apple ecosystem. HealthKit and Apple sign-in are load-bearing; there is no Android target, deliberately.

## Principles

Ordered by importance. An agent under time pressure should read the first three.

### Simplicity Over Capability

Every feature added is friction risked. Eater's value is that it does less than other trackers — that's a feature, not a limitation.

**Why:** The casual eater chose Eater because other apps were too much. Complexity is the failure mode that killed every tracker before it.
**This means:**
- No feature should *require* configuration or explanation to deliver value on first use.
- Personalization may exist, but the app must work great for someone who never touches a setting.
- Prefer removing UI over adding it; a few focused screens beat a dashboard of tabs.
- If a feature needs a tutorial, it's too complex — simplify it until it works on first use, or cut it.

### Warmth Is Non-Negotiable

The emotional experience matters as much as the functional one. Every screen, message, and interaction should feel warm, encouraging, and judgment-free.

**Why:** Calorie tracking is associated with anxiety and disordered eating. Eater must actively counteract that.
**This means:**
- Never use alarm red for "over budget." The design system's muted coral exists for restraint, not warnings — use it sparingly.
- Empty states invite ("What's for lunch?"), they don't demand ("No meals logged").
- Celebrate consistency, never restriction. Personal, private motivation (a streak, a personal goal) is welcome; comparison and social pressure are not.
- Refinement is collaborative, never blame: helping a user adjust an estimate ("make it a large") is warm; framing it as "the app got it wrong" is not.

### Good Enough Beats Precise

AI estimates are imperfect, and the *user* should never feel they need to fix them. A rough number someone actually logs beats a precise one they never enter.

**Why:** Accuracy anxiety is what kills tracking habits. If users second-guess the number, they stop.
**This means:**
- This is a rule about *presentation*: never show decimals, round to friendly numbers ("about 450 cal," not "447 cal"), and never imply the user must correct the AI.
- It is **not** an excuse to stop improving the engine. Under the hood we actively pursue accuracy and measure it (offline evaluation, better models for hard cases). Pursuing real accuracy is how we earn the right to present round numbers confidently.
- No manual food-data entry as the path to a number — no database search, barcode, or gram-level input by the user. The photo is the method. (Server-side grounding the AI's own estimate in nutrition data is fine — it's invisible and adds no friction.)

### Build for One Persona

Eater has one user: the casual health-conscious eater. Every decision serves that person.

**Why:** Serving multiple personas means compromising for all of them — and the casual user always loses to the louder, more specific power user.
**This means:**
- Add features because the casual eater needs them, not because "some users might want it."
- When evaluating a change, ask: "would a friend who's never counted a calorie understand this?"
- Features whose value only appears after weeks of data, or that exist to optimize performance, serve the wrong person.

### Collect Only What We Use

Don't read, store, or accumulate user data — especially sensitive health data — that the product doesn't actually surface or act on.

**Why:** Eater asks for intimate Apple Health data. That trust is earned by minimalism. Collecting data "for the future" with no present purpose is a privacy liability and quiet scope creep.
**This means:**
- Only request HealthKit data types that feed a real, shipped capability.
- If a metric isn't displayed or used in a calculation, don't read it.
- When a feature is cut, cut its data collection with it.

### Ship Pragmatically

Choose the simplest architecture that works today. Don't future-proof, don't abstract prematurely, don't build for scale that doesn't exist.

**Why:** Eater is a solo, side-project-scale product. Over-engineering wastes the scarcest resource (time) and makes the code harder to change.
**This means:**
- Client-rendered auth pages are fine — no SSR complexity needed.
- iOS reading Firestore directly beats routing everything through the API.
- Three similar lines beat an abstraction used once. No feature flags, no backwards-compat shims — just change the code.

## Tensions We Live With

### Accuracy vs. Speed

More follow-up questions ("How large was the portion?") yield better estimates but add friction to the core loop.

**Current stance:** Default to speed — one photo, one estimate, done. Ask follow-ups only when confidence is genuinely low, and keep them few and smart.
**Why it's permanent:** Users want both accurate numbers and a fast experience; the right balance depends on the meal and how much the user cares that day.

### Simplicity vs. Personalization

Config is allowed now — but every knob risks making the app feel like the heavy trackers Eater rejects.

**Current stance:** Personalization is opt-in and invisible by default. Defaults must be excellent so the casual user never needs to open settings; the knobs are there for those who go looking.
**Why it's permanent:** A casual user's appetite for control grows with use, but the app must still feel effortless to someone on day one.

### Simplicity vs. Usefulness

Users might benefit from more data — trends, timing patterns, richer activity insight. Every addition makes the app busier.

**Current stance:** Keep the daily view simple (calories + macros + burns). Add historical or activity views only when they serve awareness, not analysis.
**Why it's permanent:** The line between "useful context" and "intimidating dashboard" moves with each user and each feature.

## Non-Goals

Deliberate refusals — temptations to actively resist, distinct from the reasonable-adjacent territory under "Where this stops."

### We Don't Prescribe

**What we don't do:** Eater never tells the user what to eat, generates meal plans or recipes, recommends dietary changes, or prescribes workouts. It tracks what you ate and what you did, and lets you schedule your *own* intentions.
**Why not:** Prescription turns a companion into a coach — it requires expertise, adds enormous scope, and changes the emotional relationship by giving the app opinions about your choices.
**What to do instead:** Redirect prescriptive ideas toward better awareness. Help users understand what they ate and did, not what they "should" have. Workout *scheduling* is allowed precisely because it's user-authored, not app-recommended.

### No Social or Comparison

**What we don't do:** No sharing, friend lists, leaderboards, community challenges, or accountability partners.
**Why not:** Social features introduce comparison and judgment — the exact dynamics Eater is built to avoid — plus heavy complexity (privacy, moderation, notifications).
**What to do instead:** Eater is a personal tool. Motivation stays private and self-directed. If someone wants to share a meal, they can screenshot it.

### No Analytics Dashboards

**What we don't do:** No weekly/monthly trend charts, micronutrient breakdowns, exportable reports, or comparative analytics as user-facing surfaces. The daily picture is the product.
**Why not:** Analytics serve power users optimizing over time; the casual eater wants a quick glance at today. Dashboards also imply a precision that conflicts with "good enough."
**What to do instead:** If users need more insight, make the daily view clearer — not more screens or time dimensions. (Internal developer tooling for measuring accuracy is not a user-facing analytics feature and is fine.)

### No Scale or Enterprise Engineering

**What we don't do:** Don't architect for millions of users, multi-tenancy, horizontal scaling, or enterprise deployment. Don't add infrastructure complexity for hypothetical load.
**Why not:** Eater is solo and side-project-scale on a free infra tier. Over-engineering for scale wastes time and adds complexity that makes the code harder to change.
**What to do instead:** Choose the simplest thing that works today. Firebase handles the infrastructure. Solve scaling problems when there's evidence, not speculation.

## When Principles Conflict

When two principles pull opposite directions, this priority stack applies (highest wins):

1. **Simplicity Over Capability** — always wins in a direct conflict.
2. **Warmth Is Non-Negotiable** — never sacrifice emotional safety for anything below this line.
3. **Good Enough Beats Precise** — rough and shipped beats perfect and stuck.
4. **Build for One Persona** — the casual eater's needs override hypothetical users.
5. **Collect Only What We Use** — minimalism over convenience when handling user data.
6. **Ship Pragmatically** — pragmatism guides implementation, not product direction.

**Example:** Warmth suggests an encouraging message on every logged meal, but Simplicity says the screen is busy enough. Simplicity ranks higher, so skip the message — then look for the simplest way to feel warm anyway (a subtle animation over added text).

## Long-Term Shape

### Trajectory

The aim is a polished iOS app shipped to the App Store for real users — not a tech demo. But it stays small and focused: a sharp tool for one persona, not a growth-and-monetization chase. Success is depth on the core loop and emotional posture, not breadth of features or size of user base. The constant risk to steer against is feature gravity pulling Eater toward becoming another MyFitnessPal.

### What "done" looks like

Open-ended. There's no fixed end state; the steady state is simply that the daily loop is excellent and keeps working with minimal upkeep. The nearest concrete milestone is a shippable App Store release of the core loop — everything after that is iteration, not a finish line.

### Exit signals

- Maintaining it (especially per-analysis API cost) stops being worth the value it returns day to day.
- It has drifted into a feature-heavy tracker indistinguishable from the incumbents it was built to escape.

## Decision Tests

These scenarios validate the ethos produces the right answers, grounded in the code where possible.

- **Q:** Add a food-search database so users can manually look up items? → **A:** No — *Good Enough Beats Precise* and *Simplicity* both refuse it. The AI estimate is the whole approach; manual lookup adds friction and implies the estimate isn't trustworthy. See `api/src/routes/meals.ts` — analysis goes straight to Claude with the photo, no database layer.
- **Q:** Show a red warning when a user exceeds their budget? → **A:** No — *Warmth Is Non-Negotiable*. Use neutral tones and gentle language; the muted coral (`oklch(0.58 0.16 30)` in `DESIGN-GUIDELINES.md`) is for restraint, not alarm, and should be used sparingly even then.
- **Q:** Read extra HealthKit metrics now so a future feature can use them? → **A:** No — *Collect Only What We Use*. Read a health data type only when a shipped capability surfaces or acts on it.
- **Q:** Add a weekly workout plan with exercises, sets, and reps? → **A:** No — that's full training programming, which falls under *Where this stops*, and prescribing workouts is a non-goal. Light, user-authored scheduling only.
- **Q:** Let users tweak an estimate after the fact? → **A:** Yes, if framed collaboratively — *Warmth* allows refinement ("make it a large") but never a "the app was wrong" correction flow.

## How We Talk About This

Agents writing copy, error messages, and UI text follow these.

- **Awareness, not accountability:** We help users understand what they eat — never scold, warn, or guilt-trip about going over budget.
- **Estimates, not precision:** "about 450 calories," not "452 calories." Round numbers, casual language.
- **Companion, not coach:** Alongside the user, not above them. Observations and encouragement ("Nice, solid protein in that one"), never imperatives ("You should eat more protein").
- **Refinement, not correction:** When a user adjusts an estimate, the tone is collaborative help, never an admission the app failed.
- **Tone:** Warm, encouraging, brief. Think Headspace meets Bear. Never clinical, never corporate.
- **Visual reference:** Follow `DESIGN-GUIDELINES.md` — earthy greens, warm cream, Nunito. Don't override it with stark or clinical aesthetics.

</ethos>
