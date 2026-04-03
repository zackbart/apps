<principles>

# Technical & Product Principles

## Simplicity Over Capability

Every feature added is friction risked. Eater's value is that it does less than other trackers — that's a feature, not a limitation. Before adding anything, ask: does this make the daily snap-and-log loop easier or harder?

**Why:** The casual health-conscious eater chose Eater because other apps were too much. The moment Eater feels like MyFitnessPal, we've lost.

**This means:**
- No feature should require configuration or explanation to use
- Prefer removing UI elements over adding them
- A single screen with today's summary is more valuable than a dashboard with tabs
- If a feature needs a tutorial, it's too complex for Eater

## Good Enough Beats Precise

AI estimates are imperfect — and that's fine. A rough calorie count that someone actually logs is infinitely more useful than a precise one they never bothered to enter.

**Why:** Accuracy anxiety is what kills tracking habits. If users worry about whether the app got the number right, they'll second-guess, re-enter, and eventually stop.

**This means:**
- Never show decimal places in calorie or macro displays
- Don't add manual correction flows that imply the AI got it wrong
- Round numbers are friendlier — display "about 450 cal" not "447 cal"
- No barcode scanning, food database search, or gram-level input

## Warmth Is Non-Negotiable

The emotional experience of using Eater matters as much as the functional experience. Every screen, message, and interaction should feel warm, encouraging, and judgment-free.

**Why:** Calorie tracking has a well-documented association with anxiety and disordered eating. Eater must actively counteract that by making tracking feel supportive.

**This means:**
- Never use red for "over budget" — use neutral tones and gentle language
- Empty states should be inviting ("What's for lunch?"), not demanding ("No meals logged")
- Celebrate consistency, not restriction
- The design system (earthy greens, warm cream, Nunito) exists to reinforce this — don't override it with stark or clinical aesthetics

## Build for One Persona

Eater has one user: the casual health-conscious eater. Every decision should serve that person. Features that serve power users, fitness enthusiasts, or nutritionists are out of scope — even if they'd be easy to add.

**Why:** Serving multiple personas means compromising for all of them. The casual user will always lose to the power user in feature negotiations because power user needs are louder and more specific.

**This means:**
- Don't add features because "some users might want it" — add them because the casual eater needs them
- When evaluating a PR, ask "would my friend who's never counted a calorie understand this?"
- Resist requests for CSV export, custom macro targets, or detailed nutrient breakdowns

## Ship Pragmatically

Choose the simplest architecture that works today. Don't future-proof, don't abstract prematurely, don't build for scale that doesn't exist.

**Why:** Eater is a personal project built for real use. Over-engineering wastes time and adds complexity that makes the codebase harder to change later.

**This means:**
- Client-rendered auth pages are fine — no need for SSR complexity
- iOS reading Firestore directly is simpler than routing everything through the API
- Three similar lines of code are better than an abstraction used once
- No feature flags, no backwards-compatibility shims — just change the code

## Tensions We Live With

These are real tradeoffs that don't resolve cleanly — they require judgment every time.

### Accuracy vs. Speed

AI meal analysis could be more accurate with follow-up questions ("How large was the portion?" "Was that cooked in oil?"). But every question adds friction to the core loop.

**Current stance:** Default to speed — one photo, one estimate, done. Only ask follow-ups when the AI confidence is genuinely low.
**Why it's permanent:** Users want both accurate numbers and a fast experience. There's no single right answer — it depends on the meal, the context, and how much the user cares that day.

### Simplicity vs. Usefulness

Users might benefit from more data — micronutrient tracking, weekly trends, meal timing patterns. But every addition makes the app busier and more intimidating.

**Current stance:** Keep the daily view simple (calories + 3 macros + burns). Add historical views only if they serve awareness, not analysis.
**Why it's permanent:** The casual user's appetite for information grows as they use the app, but the app must still feel approachable to someone on day one.

## When Principles Conflict

When two principles pull in opposite directions, use this priority stack (highest wins):

1. **Simplicity Over Capability** — always wins in a direct conflict
2. **Warmth Is Non-Negotiable** — never sacrifice emotional safety for anything below this line
3. **Good Enough Beats Precise** — rough and shipped beats perfect and stuck
4. **Build for One Persona** — the casual eater's needs override hypothetical users
5. **Ship Pragmatically** — pragmatism guides implementation, not product direction

**Example:** Warmth says add an encouraging message when logging a meal, but Simplicity says the screen is already busy enough. Because Simplicity ranks higher, skip the message — but look for the simplest way to feel warm (e.g., a subtle animation instead of text).

## Decision Tests

These scenarios validate that the principles above produce the right answers:

- **Q:** Should we add a food search database so users can manually look up items? → **A:** "Simplicity Over Capability" and "Good Enough Beats Precise" both say no. The AI estimate is the whole approach. Manual lookup adds friction and implies the estimate isn't trustworthy. **See:** `api/src/routes/meals.ts` — meal analysis goes straight to Claude with the photo, no database layer.

- **Q:** Should we show a red warning when a user exceeds their calorie budget? → **A:** "Warmth Is Non-Negotiable" says absolutely not. Use neutral tones and gentle language. The destructive color in the design system is a muted coral, not alarm red, and even that should be used sparingly. **See:** `DESIGN-GUIDELINES.md` — the destructive color is `oklch(0.58 0.16 30)`, deliberately warm and muted.

- **Q:** Should we add weekly trend charts to the history view? → **A:** "Build for One Persona" says probably not — the casual eater wants a daily snapshot, not analytics. If we ever add trends, "Simplicity vs. Usefulness" tension says keep it to one simple visualization, not a dashboard.

</principles>
