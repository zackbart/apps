# Workout Tracking & Light Planning

> **Status:** Planning brief — approved decisions below, ready to hand to a build agent.
> **Owner:** Zack
> **Platform:** iOS only for v1 (it's Apple Health–driven). Web is out of scope for this project.

## Summary

Add a **Workouts** surface to the iOS app that does two things:

1. **Tracks workout history** by reading richer workout data we already pull from Apple Health, and displaying it well.
2. **Lets the user plan workouts ahead of time** as simple scheduled intentions (a type + a day), then check them off — with a gentle "did this complete your plan?" suggestion when Health logs a matching workout.

This is deliberately scoped *small*. It is a light planner, not a training app.

## Why

The app already reads a lot from HealthKit (active/basal energy, steps, workouts with HR stats, distance, etc.) but mostly uses it to feed the calorie budget. Users have no way to *see* their workout history inside Eater, and no way to set an intention for the days ahead. Closing that loop — burned vs. consumed, plus a lightweight "what's planned" — completes the daily picture the vision already calls for ("Activity burn tracking to complete the daily picture").

## Decisions (locked)

These were decided during planning. Don't relitigate them in the build; if one turns out wrong, flag it.

| Question | Decision |
|---|---|
| Where does it live? | **New `Workouts` tab** — 5 tabs total: Today / History / Workouts / Challenges / Settings. Challenges stays. |
| Tab contents | Two sections: **Upcoming** (planned) and **Past** (from Health). |
| Planning complexity | **Scheduled intentions only** — pick a workout type + a day, optional duration estimate + note. **No sets/reps/exercises/weights.** |
| Workout types | **Curated list** mapped to `HKWorkoutActivityType` (Run, Walk, Strength, Cycle, Yoga, Swim, HIIT, etc.). No free text in v1. |
| Apple Health writes | **None.** Eater stays read-only from Health for this project. We do not write planned or completed workouts back as `HKWorkout`. |
| Plan → budget | **No tie-in.** A planned workout does **not** change today's calorie budget. Budget reflects only actual completed burns (existing behavior). |
| Completion | **Manual check-off**, plus **Suggest match**: when Health logs a workout of the same type on a planned day, show "Did this complete your planned Run?" for the user to confirm. No silent auto-matching. |
| Notifications | **None.** Planned workouts are a passive list the user sees when they open the app. No notification permission, no scheduling infra. |

## Scope

**In scope (v1):**
- New Workouts tab with Upcoming + Past sections.
- A "Plan a workout" sheet: curated type picker, date picker, optional duration estimate, optional short note.
- Planned-workout persistence (new Firestore collection — see Data Model).
- Past workouts view that surfaces the rich Health data we already read (type, duration, calories, distance, avg/max HR where present).
- Manual check-off of a planned workout.
- Suggest-match prompt when an actual Health workout plausibly fulfills a plan.

**Out of scope (v1) — do not build:**
- Exercises, sets, reps, weights, or any programming.
- Recurring/weekly routine templates. (Possible v2; not now.)
- Writing anything back to Apple Health.
- Notifications/reminders.
- Web parity for workouts.
- Letting planned workouts pre-credit the calorie budget.
- Free-text workout types.

## Data Model

New Firestore collection **`planned_workouts`** (scoped by `userId`, consistent with all other collections):

```
planned_workouts/{id}
  userId: string
  date: string            // logical day, YYYY-MM-DD in the user's tz (see day-boundary lib)
  type: string            // enum value from the curated list, mapped to HKWorkoutActivityType
  estimatedDurationMin?: number
  note?: string
  status: 'planned' | 'completed' | 'skipped'
  matchedBurnId?: string  // set when a Health workout (burns doc) fulfilled this plan
  createdAt: string       // ISO 8601 UTC
  completedAt?: string    // ISO 8601 UTC
```

**Past workouts** need no new storage — they already exist in the `burns` collection (`source: 'healthkit'`) with the extended fields (`distanceMeters`, `avgHeartRate`, `maxHeartRate`, `activeKcal`, `totalKcal`, etc.). The Past section reads existing `burns` / `daily_health`.

**Persistence path:** follow the existing iOS pattern — the iOS app reads/writes Firestore **directly** for simple per-user collections (as it does for meals/burns), rather than routing through the API. Add `planned_workouts` rules to `firestore.rules` mirroring the existing per-`userId` ownership pattern. (If the build agent finds challenges-style API routing is cleaner here, flag the tradeoff — but default to direct Firestore.)

## Suggest-Match Logic

When `HealthKitService` syncs a workout into `burns`:
1. Look for a `planned_workouts` doc with the same logical `date`, a `type` that maps to the synced workout's `HKWorkoutActivityType`, and `status == 'planned'`.
2. If found, surface a non-blocking confirmation in the Workouts (or Today) UI: "Did this complete your planned {Type}?"
3. On confirm → set `status: 'completed'`, `matchedBurnId`, `completedAt`. On dismiss → leave as planned (user can still check off manually).

Keep the matching heuristic intentionally simple (type + day). Don't build fuzzy time-window or duration matching in v1.

## Suggested Build Phases

1. **Data + types:** `planned_workouts` collection, `firestore.rules` entry, the curated type enum (Swift) mapped to `HKWorkoutActivityType`, and a `PlannedWorkout` model.
2. **Workouts tab shell:** add the 5th tab in `MainTabView.swift`, with empty Upcoming/Past sections.
3. **Planning:** "Plan a workout" sheet (type picker, date, optional duration/note) + Upcoming list + manual check-off.
4. **Past:** render existing Health workout data richly (reuse `BurnRow`/`SourceBadge` patterns; add per-workout detail if useful).
5. **Suggest-match:** wire the post-sync match prompt.

## Key Files (from the codebase map)

- `ios/eater/eater/Views/MainTabView.swift` — add the Workouts tab.
- `ios/eater/eater/Services/HealthKitService.swift` — already reads workouts + writes `burns`; hook the suggest-match check here after sync.
- `ios/eater/eater/Services/BurnService.swift` — source of Past workout data.
- New: `ios/eater/eater/Views/Workouts/` (WorkoutsView, PlanWorkoutSheet, etc.), `Models/PlannedWorkout.swift`, a `PlannedWorkoutService.swift`.
- `firestore.rules` — add `planned_workouts` ownership rule.

## Ethos Alignment

The ethos (`ethos.md`) was already evolved to accommodate this project — these changes have **landed**, not pending. Build within them:

- **Persona:** `ethos.md` now states the casual eater "also wants to *see* their activity and set simple, self-authored workout intentions." The hard line stays: Eater is "not a training/programming app" (see the anti-persona and the *Where this stops* boundary on full workout/training programming).
- **"We Don't Prescribe" non-goal:** Prescribing workouts is a non-goal, but **user-authored scheduling is explicitly carved out as allowed**. Eater never suggests what workout to do, when, or how — the user schedules their own intentions.
- **"Simplicity Over Capability":** A 5th tab adds surface. Justify it by keeping the tab dead-simple (two lists, one sheet) and resisting all v2 creep (routines, exercises, reminders). The "if it needs a tutorial, it's too complex" test must still pass.
- **"Collect Only What We Use":** The Decision Tests in `ethos.md` explicitly forbid reading HealthKit data for "future use." Only request workout/health data types this feature actually surfaces.

## Open Questions / Notes for the build agent

- Confirm `HKCharacteristicType`/`HKWorkoutActivityType` coverage for the curated list against what the app already requests in `HealthKitService`.
- Decide the Past section's depth: a simple list vs. tappable detail. Lean simple first.
- The `ActivityView.swift` file contains a struct named `SettingsView` (rename leftover) — unrelated, but if you touch tab wiring, consider renaming the file for clarity.
