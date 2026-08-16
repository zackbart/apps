# Luna accuracy evaluation

Date: 2026-08-10

This is a historical cutover evaluation. The current backend and application data run on Cloudflare Worker, AI Gateway, and D1. Firebase remains only for authentication.

## Result

On Eater's 30 labeled text fixtures, the Cloudflare Worker pipeline using
`openai/gpt-5.6-luna` outperformed the production Claude pipeline.

| Metric | Production Claude | Worker + Luna |
| --- | ---: | ---: |
| Calorie MAE | 78.5 kcal | 18.9 kcal |
| Calorie MAPE | 15.3% | 4.4% |
| Within 10% | 60.0% | 86.7% |
| Within 20% | 73.3% | 93.3% |
| Protein MAE | 4.7 g | 2.0 g |
| Carb MAE | 7.4 g | 2.8 g |
| Fat MAE | 4.9 g | 1.6 g |

Calorie MAE by difficulty:

| Difficulty | Production Claude | Worker + Luna |
| --- | ---: | ---: |
| Easy (15) | 4.1 kcal | 3.1 kcal |
| Medium (9) | 71.7 kcal | 14.2 kcal |
| Hard (6) | 274.7 kcal | 65.3 kcal |

## Method

- Sent the same descriptions to the production Claude endpoint and the preview
  Worker endpoint.
- Used an isolated Firebase Auth user and removed all generated D1 and auth data after the run.
- Kept the production responses and Luna responses separate through
  `EVAL_OUTPUT_PATH`.
- Used medium reasoning for Luna and strict JSON-schema output.
- Increased `max_output_tokens` because reasoning tokens had caused complex
  meal JSON to be truncated at the previous 1,800-token limit.

## Fixture corrections

The evaluation found three incorrect labels and corrected them before computing
the final score:

- The loaded Chipotle burrito components total 1,495 kcal, not 1,175 kcal.
- The listed Chipotle bowl components total 660 kcal, not 705 kcal.
- Two eggs plus one teaspoon of butter are about 190 kcal. The old fixture and
  prompt counted cooking fat twice.

## Terra comparison

Terra was tested on the 10 meals that Luna marked medium or low confidence.
Terra's calorie MAE was 71.2 kcal versus Luna's 53.8 kcal on that subset. Terra
improved 3 meals, tied 2, and worsened 5. Do not automatically escalate every
uncertain meal to Terra.

Clarification remains useful. For example, specifying the Caesar dressing
amount moved a 623-kcal initial estimate to 536 kcal against a 470-kcal
reference.

## Remaining gap

All 30 fixtures are text-only. These results establish text-analysis quality,
not photo portion-estimation quality. Add a separate photo set made from weighed
meals with known ingredients and cooking fat before claiming vision parity.

During the bulk run, Cloudflare's managed upstream credential returned
`2021: Invalid User Credentials` after a burst of calls. Short batches worked,
and a normal single request still succeeded several minutes later. Treat this as
a bulk-eval operational limit until Cloudflare documents or resolves it.
