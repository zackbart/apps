# Calorie-Accuracy Eval Harness (Stage 1)

Internal developer tooling that measures how accurate the meal-analysis pipeline
(`POST /meals/analyze`) is against fixtures with **known ground-truth nutrition**.

This is **not** a user-facing feature. It is the offline measurement foundation
called for in `docs/calorie-accuracy.md` (Stage 1). It exists so prompt/model/
threshold changes can be reported as deltas, not vibes. It deliberately does not
touch any user-facing surface (respects the ethos "No Analytics Dashboards"
non-goal).

Everything is self-contained in this directory.

## Files

| File | What |
|------|------|
| `fixtures.json` | ~30 fixture meals, **metadata only** (no image binaries). Ground truth + source + difficulty. |
| `metrics.ts` | Pure, dependency-free metric functions (MAE, MAPE, pctWithin, calibration, summarize). |
| `metrics.test.ts` | `node:test` unit tests with hand-computed expectations + edge cases. |
| `runner.ts` | The runnable harness — offline (default) and `--live` modes. |
| `recorded.json` | **Generated** by `--live` (gitignore-able). Estimates keyed by fixture id. Not committed. |
| `tsconfig.json` | Typecheck config for this directory (the parent `api/tsconfig.json` only scopes `src/`). |

## Running

From `api/` (deps already declared in `api/package.json` — run `npm install` once):

### Offline / dry-run (default — no network, no credentials)

```bash
node --import tsx evals/runner.ts
```

- Loads + validates every fixture's shape.
- If a sibling `recorded.json` exists, prints the full metrics report.
- Otherwise prints the fixture inventory + difficulty histogram and exits 0.
- Runs with **zero external dependencies or credentials.**

### Tests

```bash
node --import tsx --test evals/metrics.test.ts
```

### Typecheck

```bash
npx tsc --noEmit -p evals/tsconfig.json
```

### Live mode (opt-in — hits the real pipeline)

```bash
export EATER_API_URL=http://localhost:3001        # optional, this is the default
export EVAL_AUTH_TOKEN=<firebase-id-token>         # required; a real ID token for a test user
node --import tsx evals/runner.ts --live
```

For each fixture, live mode fetches the external `imageUrl` (if present) to
base64, POSTs `{ imageBase64, mimeType, description }` to `/meals/analyze`,
collects the estimate, writes `recorded.json`, then prints metrics.

If `EVAL_AUTH_TOKEN` is missing it prints guidance and exits non-zero
**without making any calls**. No secrets are hardcoded anywhere.

> Get an ID token by signing in as a test user and reading
> `getAuth().currentUser.getIdToken()` (see `web/src/lib/api.ts`), or via the
> Firebase Auth REST `signInWithPassword` endpoint. ID tokens expire after ~1h.

A typical loop: run `--live` to produce `recorded.json`, commit nothing, then
re-run offline (or just read the printed report) to inspect metrics. To A/B a
prompt/model change, re-run `--live` and compare the two reports.

## Where images live

**Images are never committed.** Per the locked decision in
`docs/calorie-accuracy.md`, fixtures are metadata-only and images are external.
`fixtures.json` carries an `imageUrl` (nullable) pointing at an external source;
live mode fetches it at run time. Many fixtures are `imageUrl: null` — those are
**text/description-only** fixtures that exercise the Haiku text path.

## Adding a fixture

Append an object to the `fixtures` array in `fixtures.json`:

```jsonc
{
  "id": "kebab-case-unique-id",
  "description": "Human description sent to the pipeline as the meal description.",
  "imageUrl": "https://.../photo.jpg",   // or null for text-only
  "source": "Where the ground truth came from (USDA / chain published / label)",
  "groundTruth": { "calories": 0, "proteinG": 0, "carbsG": 0, "fatG": 0 },
  "difficulty": "easy",                    // easy | medium | hard
  "notes": "Provenance / caveats. Flag any approximate numbers here."
}
```

Rules:
- `id` must be unique (the runner errors on duplicates).
- All four `groundTruth` numbers are required and must be numeric (grams; calories kcal).
- Use **publicly verifiable** ground truth: nutrition labels, chain published
  nutrition, or USDA FoodData Central. Note any approximations in `notes`.
- Difficulty intent: `easy` = single foods / labeled items; `medium` = simple
  composed or chain items; `hard` = mixed restaurant plates / hidden fats /
  highly portion-dependent meals.

## Metric definitions

- **MAE** (Mean Absolute Error): mean of `|estimate − truth|`, in the nutrient's
  unit (kcal or grams). Lower is better; 0 is perfect.
- **MAPE** (Mean Absolute Percentage Error): mean of
  `|estimate − truth| / |truth|`, as a percent. Per the research doc, MAPE is
  the honest dispersion metric (signed % differences cancel out and hide
  per-meal error). Records with `truth === 0` are **excluded** from MAPE (the
  percentage is undefined) and counted separately as `zero-truth excl.`
- **pctWithin(tolerancePct)**: fraction of meals whose calorie estimate is
  within ±`tolerancePct` of truth (boundary inclusive). Reported at ±10% and ±20%.
- **calibration**: buckets records by the model's self-reported `confidence`
  (high / medium / low) and reports calorie MAE/MAPE and ±10%/±20% per bucket.
  The research doc warns LLM-verbalized confidence is typically overconfident;
  this table is the direct check of whether `confidence` tracks actual error.

## Notes on ground-truth provenance

Many `groundTruth` numbers are sourced from public USDA / chain-published /
label data and rounded to whole numbers; restaurant and composite ("hard")
fixtures are approximate because real portions vary. Each fixture's `notes`
field flags where a value is approximate or composed — re-verify those against
the live source before treating any figure as authoritative.
