<ethos>

# Eater — Ethos

## Why This Exists

### The problem

Tracking what you eat should be effortless, but existing calorie trackers — MyFitnessPal, Lose It, Cronometer — demand manual data entry, barcode scanning, and searching through massive food databases. That friction kills consistency. Most people try for a week, get annoyed, and quit. The data they'd get is precise, but precision they never enter is worth nothing.

The second problem is emotional. Calorie tracking often feels anxious and judgmental — red numbers, stern warnings, guilt. That framing has a well-documented association with disordered eating. Tracking should feel like a warm companion helping you understand what you eat and how you train, not a scale passing judgment.

### Origin

The bet: AI vision can now handle the hard part. Snap a photo of your meal, get a reasonable calorie and macro estimate, and move on. The numbers don't need to be perfect — they need to be good enough to build awareness, and the process needs to be so easy that you actually do it every day. That capability is what makes Eater make sense now in a way it wouldn't have a few years ago.

As the primary user's life evolved — adding serious running and lifting alongside the nutrition piece — Eater evolved with it. Training and nutrition are deeply entangled: you cannot make sense of what you ate without knowing what you did. Eater now holds both sides of that picture: the meals and the work.

### What failed before

- **Traditional trackers (MyFitnessPal, Lose It, Cronometer):** Manual entry and database search are too much friction for someone who isn't already obsessed. Consistency collapses within days.
- **Dedicated training apps (Strong, Strava, Garmin):** Excellent at workouts; blind to food. No unified daily picture.
- **Tracking nothing:** The alternative most people land on — no awareness at all.

### How this is different

Eater is focused by design. Its value is doing *less* friction than other trackers while covering *more* of the actual daily picture. The differentiation isn't a longer feature list — it's the deliberate refusal to add friction, and a warm, judgment-free emotional posture that incumbents don't even attempt. The moment Eater feels like MyFitnessPal, it has lost.

## Who It's For

### The Training and Nutrition-Aware User

**Role:** Someone who runs and lifts seriously, cares about eating well to support that training, but doesn't want to obsess or optimize. They plan their own workouts, log their own meals, and want a clear picture of both — without being told what to do.

**Context:** Apple ecosystem. Steady training cadence (runs with distance and pace targets; lifts with planned sets, reps, and weight). A mix of home-cooked and restaurant meals. Strong sense of self-direction: they choose their own goals, their own programming, their own targets. They want a tool that faithfully records what they plan and what they do — not one that prescribes, critiques, or coaches.

**Core need:** A unified daily picture of calories, macros, training load, and activity — with near-zero effort. Log a meal with a photo. Plan a run. Record a lift. See it all in one place.

**Frustration without this:** Either tracks nothing and loses the picture entirely, or juggles three apps (a food tracker, a training log, a fitness aggregator) with no unified view.

### Not for

- **The passive health-curious user who doesn't train:** Eater's training features will feel like noise for someone who just wants a diet snapshot. A lighter-weight app is a better fit.
- **The coached athlete or clinical nutrition client:** Someone whose program comes from a coach or registered dietitian, who needs prescription, periodization, and clinically precise data. Eater never prescribes — it logs what you plan and did.
- **The Android / non-Apple user:** Eater is built on HealthKit and the Apple ecosystem. There is no Android plan. They should look elsewhere.

## What Success Looks Like

- Users log meals consistently — not just the first week, but as an ongoing habit — because the friction is low enough to sustain.
- Opening the app is a neutral-to-positive experience, never a dreaded one. Users feel understood, not judged.
- Someone can take a photo and understand what they ate in under 10 seconds, with no tutorial and no setup.
- A user gets the full daily picture — eaten vs. burned, planned vs. completed — without leaving the app or doing math.
- Training intentions (a run target, a lift plan) live alongside meals, and completion is just a tap. The picture is whole.

## Scope

### In scope — must be excellent

- **Photo-based meal logging with AI analysis** — the core loop. Snap, estimate, done.
- **A clear daily calorie and macro snapshot** — today's picture at a glance, no analysis required.
- **Activity and burn awareness from Apple Health** — completing the eaten-vs-burned picture, including seeing past workouts with real data (distance, pace, duration).
- **Self-authored workout planning** — plan a run with distance and pace targets; plan a lift with ordered exercises, sets, reps, and weight. The user writes the plan; the app holds it.
- **Training completion and logging** — mark a run done, capture what Apple Health measured. Log a lift set-by-set in-app with per-set reps, weight, and RPE. Attach the Apple Strength Training session for calories and HR.
- **Strength tracking** — estimated 1RM, personal records, session volume. Light but real.
- **Endurance data** — distance, derived pace, splits, cadence from Apple Health. Surfaced in the run row.
- **A calorie budget that adapts** to the user's body and daily activity, so the daily number is meaningfully theirs.

### Where this stops

- **Prescriptive training programming:** Eater logs what the user plans — it never generates a training program, recommends workouts, or tells the user what to do next. Sets, reps, and targets are user-authored or imported from a connector; the app does not prescribe them.
- **Auto-progression and coaching AI:** No "increase your weight next week," no recovery scoring, no readiness recommendations. Tracking yes; coaching no.
- **Medical or clinical nutrition:** Eater is for everyday awareness, not diagnosis, therapy, or clinical accuracy.
- **Non-Apple platforms:** Android and other ecosystems are outside the line.

### Platform scope

- **Primary platform:** iOS — the native app is the daily driver for photo capture, meal logging, workout planning, and live set-logging. HealthKit-driven features live exclusively here.
- **AI connector (MCP):** Claude.ai connectors can read nutrition and activity history, and can plan workouts on the user's behalf (runs with targets, lift sessions with exercises and sets). Live set-logging is iOS-only.
- **No web front-end:** The standalone web app is retired. The only web surface in the MCP service is the OAuth consent page (`/oauth/consent`), served same-origin with the OAuth endpoints it calls.

## Constraints

Real-world limits shaping every decision. If these change, the calculus changes.

- **Team:** Solo maintainer, built as a nights-and-weekends side project. Favor simple, low-maintenance solutions over anything that assumes a team or ops function.
- **Money — infra:** Firebase Spark (free) tier. No native Firestore TTL, limited quotas, no paid infrastructure budget. This already shapes patterns like the MCP OAuth store's opportunistic cleanup sweep.
- **Money — AI:** Every meal analysis costs Anthropic API money out of pocket. A real budget line that constrains model choice and any accuracy work (e.g., tiered escalation, extra calls).
- **Tech:** Locked to the Apple ecosystem. HealthKit and Apple sign-in are load-bearing; there is no Android target, deliberately.

## Principles

Ordered by importance. An agent under time pressure should read the first three.

### Simplicity Over Capability

Every feature added is friction risked. Eater's value is that it does less than other trackers — that's a feature, not a limitation. Training features follow the same rule: a lift plan is five lines of text, not a periodized block builder.

**Why:** The user chose Eater because other apps were too much. Complexity is the failure mode that killed every tracker before it.
**This means:**
- No feature should *require* configuration or explanation to deliver value on first use.
- Personalization may exist, but the app must work great for someone who never touches a setting.
- Prefer removing UI over adding it; a few focused screens beat a dashboard of tabs.
- If a feature needs a tutorial, it's too complex — simplify it until it works on first use, or cut it.

### Warmth Is Non-Negotiable

The emotional experience matters as much as the functional one. Every screen, message, and interaction should feel warm, encouraging, and judgment-free. This applies equally to nutrition and training: a missed lift is not a failure, and the app should never frame it as one.

**Why:** Calorie tracking is associated with anxiety and disordered eating. Training logs can become obsessive and self-critical. Eater must actively counteract both.
**This means:**
- Never use alarm red for "over budget." The design system's muted coral exists for restraint, not warnings — use it sparingly.
- Empty states invite ("What's for lunch?", "What's the plan?"), they don't demand ("No meals logged", "No workouts planned").
- Celebrate consistency, never restriction or performance. Personal, private motivation (a streak, a personal best) is welcome; comparison and social pressure are not.
- Refinement is collaborative, never blame: helping a user adjust an estimate ("make it a large") is warm; framing it as "the app got it wrong" is not. Same for a missed set — log it honestly, move on.

### Good Enough Beats Precise

AI estimates are imperfect, and the *user* should never feel they need to fix them. A rough number someone actually logs beats a precise one they never enter. The same principle extends to training data: round, readable numbers ("about 8:30 pace," not "8:27.4 min/mi") keep the focus on awareness, not obsession.

**Why:** Accuracy anxiety is what kills tracking habits. If users second-guess the number, they stop.
**This means:**
- This is a rule about *presentation*: never show decimals, round to friendly numbers ("about 450 cal," not "447 cal"), and never imply the user must correct the AI.
- It is **not** an excuse to stop improving the engine. Under the hood we actively pursue accuracy and measure it (offline evaluation, better models for hard cases). Pursuing real accuracy is how we earn the right to present round numbers confidently.
- No manual food-data entry as the path to a number — no database search, barcode, or gram-level input by the user. The photo is the method.

### Build for One Persona

Eater has one user: the training and nutrition-aware person described above. Every decision serves that person.

**Why:** Serving multiple personas means compromising for all of them. The engaged, self-directed user who trains and tracks their food always loses to the louder edge cases.
**This means:**
- Add features because this person needs them, not because "some users might want it."
- When evaluating a change, ask: "does this serve the daily nutrition+training picture, or does it serve an abstract power user?"
- Training-progress features (mileage trends, volume tracking, 1RM history, PRs) serve this persona directly — they are in scope as long as they stay simple and user-authored.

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
- iOS reading Firestore directly beats routing everything through the API.
- Three similar lines beat an abstraction used once. No feature flags, no backwards-compat shims — just change the code.
- Build the training logger because the user needs it now — not because "a training logger is a natural extension."

## Tensions We Live With

### Accuracy vs. Speed

More follow-up questions ("How large was the portion?") yield better estimates but add friction to the core loop.

**Current stance:** Default to speed — one photo, one estimate, done. Ask follow-ups only when confidence is genuinely low, and keep them few and smart.
**Why it's permanent:** Users want both accurate numbers and a fast experience; the right balance depends on the meal and how much the user cares that day.

### Simplicity vs. Depth in Training

The training feature has real depth — sets, reps, weight, RPE, 1RM, pace targets — and that depth is the point. But each capability added risks making the workout section feel like a dedicated training app, which is not Eater's identity.

**Current stance:** Depth where the persona genuinely needs it (logging a set is exactly one row: reps, weight, done). No depth for its own sake. "Mid" is the ceiling: real data, no auto-progression or periodization.
**Why it's permanent:** The line between "useful training log" and "coach in your pocket" moves with each feature. Check every addition against the non-prescription principle.

### Simplicity vs. Personalization

Config is allowed — but every knob risks making the app feel like the heavy trackers Eater rejects.

**Current stance:** Personalization is opt-in and invisible by default. Defaults must be excellent so the user never needs to open settings; the knobs are there for those who go looking.
**Why it's permanent:** A user's appetite for control grows with use, but the app must still feel effortless on day one.

### Simplicity vs. Usefulness

Users benefit from training trends — mileage over time, volume by muscle group, 1RM progression. Every addition makes the app busier.

**Current stance:** Keep the daily view simple (calories + macros + burns + training status). Add progression or trend views only when they serve the self-directed training user's awareness — not as an analytics dashboard for optimization. A personal record is worth surfacing; a 16-week periodization chart is not.
**Why it's permanent:** The line between "useful context" and "intimidating dashboard" moves with each user and each feature.

## Non-Goals

Deliberate refusals — temptations to actively resist, distinct from the reasonable-adjacent territory under "Where this stops."

### We Don't Prescribe

**What we don't do:** Eater never tells the user what to eat, generates meal plans or recipes, recommends dietary changes, prescribes workouts, or tells the user what to do next in their training. It tracks what you planned and what you did, and that's it.
**Why not:** Prescription turns a companion into a coach — it requires expertise, adds enormous scope, and changes the emotional relationship by giving the app opinions about your choices.
**What to do instead:** Redirect prescriptive ideas toward better awareness. Help users understand what they ate and did, and show them their own trends — not what they "should" do. Workout scheduling and logging are allowed precisely because they are user-authored, not app-recommended.

### No Social or Comparison

**What we don't do:** No sharing, friend lists, leaderboards, community challenges, or accountability partners.
**Why not:** Social features introduce comparison and judgment — the exact dynamics Eater is built to avoid — plus heavy complexity (privacy, moderation, notifications).
**What to do instead:** Eater is a personal tool. Motivation stays private and self-directed. A personal record (1RM, longest run) is celebrated privately — never shown relative to others.

### No Coaching Analytics Dashboards

**What we don't do:** No coaching dashboards, prescriptive analytics, micronutrient breakdowns for optimization, detailed load-management graphs, or exportable performance reports as primary surfaces. The daily picture is the product.
**Why not:** Optimization dashboards serve a coaching or performance-athlete mindset. Eater is for a self-directed person who wants a clear picture of what they ate and what they did — not a performance optimization system.
**What to do instead:** Progression views for the user's own training (mileage trends, volume, 1RM history, PRs) are welcome — they serve awareness and personal motivation. Keep them simple, user-scoped, and framed as "here's what you've done," not "here's what you need to do." The daily view stays clean; historical depth lives behind a tap.

### No Scale or Enterprise Engineering

**What we don't do:** Don't architect for millions of users, multi-tenancy, horizontal scaling, or enterprise deployment. Don't add infrastructure complexity for hypothetical load.
**Why not:** Eater is solo and side-project-scale on a free infra tier. Over-engineering for scale wastes time and adds complexity that makes the code harder to change.
**What to do instead:** Choose the simplest thing that works today. Firebase handles the infrastructure. Solve scaling problems when there's evidence, not speculation.

## When Principles Conflict

When two principles pull opposite directions, this priority stack applies (highest wins):

1. **Simplicity Over Capability** — always wins in a direct conflict.
2. **Warmth Is Non-Negotiable** — never sacrifice emotional safety for anything below this line.
3. **Good Enough Beats Precise** — rough and shipped beats perfect and stuck.
4. **Build for One Persona** — this user's needs override hypothetical users.
5. **Collect Only What We Use** — minimalism over convenience when handling user data.
6. **Ship Pragmatically** — pragmatism guides implementation, not product direction.

**Example:** Warmth suggests an encouraging message on every logged set, but Simplicity says the screen is busy enough. Simplicity ranks higher, so skip the message — then look for the simplest way to feel warm anyway (a subtle animation over added text).

## Long-Term Shape

### Trajectory

The aim is a polished iOS app shipped to the App Store for real users — not a tech demo. It stays small and focused: a sharp tool for one persona, not a growth-and-monetization chase. Success is depth on the core loop (nutrition + self-directed training) and emotional posture, not breadth of features or size of user base. The constant risk to steer against is feature gravity pulling Eater toward becoming another MyFitnessPal or a coaching platform.

### What "done" looks like

Open-ended. There's no fixed end state; the steady state is simply that the daily loop is excellent and keeps working with minimal upkeep. The nearest concrete milestone is a shippable App Store release — everything after that is iteration, not a finish line.

### Exit signals

- Maintaining it (especially per-analysis API cost) stops being worth the value it returns day to day.
- It has drifted into a feature-heavy tracker or coaching platform indistinguishable from the incumbents it was built to escape.

## Decision Tests

These scenarios validate the ethos produces the right answers, grounded in the code where possible.

- **Q:** Add a food-search database so users can manually look up items? → **A:** No — *Good Enough Beats Precise* and *Simplicity* both refuse it. The AI estimate is the whole approach; manual lookup adds friction and implies the estimate isn't trustworthy. See `api/src/routes/meals.ts` — analysis goes straight to Claude with the photo, no database layer.
- **Q:** Show a red warning when a user exceeds their budget? → **A:** No — *Warmth Is Non-Negotiable*. Use neutral tones and gentle language; the muted coral (`oklch(0.58 0.16 30)` in `DESIGN-GUIDELINES.md`) is for restraint, not alarm, and should be used sparingly even then.
- **Q:** Read extra HealthKit metrics now so a future feature can use them? → **A:** No — *Collect Only What We Use*. Read a health data type only when a shipped capability surfaces or acts on it.
- **Q:** Add a weekly workout plan with exercises, sets, and reps — user-authored? → **A:** Yes — self-directed training logging is in scope. The user writes the plan; the app holds it faithfully. See `planned_workouts` in Firestore and `PlannedWorkoutService.swift`. What stays out: auto-generated plans, coaching recommendations, or app-prescribed progressions.
- **Q:** Show the user a 1RM trend or mileage-over-time chart? → **A:** Yes, if it serves the training-and-nutrition persona's self-awareness and stays simple. Frame it as "here's what you've done" — not "here's what to do next."
- **Q:** Suggest a weight increase for next week based on this week's lifts? → **A:** No — *We Don't Prescribe*. Record the set; let the user decide what's next.
- **Q:** Let users tweak an estimate after the fact? → **A:** Yes, if framed collaboratively — *Warmth* allows refinement ("make it a large") but never a "the app was wrong" correction flow.

## How We Talk About This

Agents writing copy, error messages, and UI text follow these.

- **Awareness, not accountability:** We help users understand what they eat and how they train — never scold, warn, or guilt-trip about going over budget or skipping a workout.
- **Estimates, not precision:** "about 450 calories," not "452 calories." "about 8:30 pace," not "8:27 min/mi." Round numbers, casual language.
- **Companion, not coach:** Alongside the user, not above them. Observations and encouragement ("Nice, solid protein in that one," "Good run — 6 miles done"), never imperatives ("You should eat more protein," "You need to run harder").
- **Refinement, not correction:** When a user adjusts an estimate, the tone is collaborative help, never an admission the app failed. When a set doesn't go as planned, log it honestly — no judgment.
- **Tone:** Warm, encouraging, brief. Think Headspace meets Bear. Never clinical, never corporate.
- **Visual reference:** Follow `DESIGN-GUIDELINES.md` — earthy greens, warm cream, Nunito. Don't override it with stark or clinical aesthetics.

</ethos>
