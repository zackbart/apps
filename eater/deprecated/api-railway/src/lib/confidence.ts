// ---------------------------------------------------------------------------
// Confidence + consistency helpers (pure, unit-tested).
//
// Research (docs/calorie-accuracy-research.md): LLM self-reported confidence is
// poorly calibrated, so we (a) keep the Atwater 4/4/9 macro-calorie guardrail
// as a downgrade signal and (b) when enabled, derive confidence from agreement
// across multiple samples rather than trusting the model's stated value.
// ---------------------------------------------------------------------------

export type Confidence = 'low' | 'medium' | 'high'

export interface MacroTotals {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  /** Optional. Fiber is a subset of carbsG; see atwaterCalories for why it matters. */
  fiberG?: number
}

/**
 * Atwater factors: protein 4, carbs 4, fat 9 kcal/g. Fiber sits inside carbsG and
 * is counted there at the full 4 kcal/g, but dietary fiber yields only ~2 net
 * metabolizable kcal/g — so we subtract the 2 kcal/g over-count. This stops the
 * guardrail from penalizing high-fiber meals (legumes, whole grains, bran) when
 * the model reports true net calories. The model is prompted to align calories
 * with gross 4/4/9 (prompts.ts CONSISTENCY CHECK), so for a compliant estimate
 * this deduction only loosens the band in proportion to fiber — never tightens it.
 */
export function atwaterCalories(t: MacroTotals): number {
  return t.proteinG * 4 + t.carbsG * 4 + t.fatG * 9 - (t.fiberG ?? 0) * 2
}

/**
 * Signed fractional discrepancy of macro-derived calories vs stated calories.
 * Positive = macros imply MORE calories than stated (the suspicious direction;
 * the inverse is expected for alcohol, which adds ~7 kcal/g not in macros).
 */
export function atwaterDiscrepancy(t: MacroTotals): number {
  if (t.calories <= 0) return 0
  return (atwaterCalories(t) - t.calories) / t.calories
}

/**
 * The existing guardrail: if macro-derived calories exceed stated by more than
 * `tolerance` (default 15%), the item is internally inconsistent — downgrade
 * confidence to prevent auto-save. 15% is a band, not equality: Atwater itself
 * varies ~11% (fiber/alcohol/matrix), so only large mismatches are flagged.
 */
export const ATWATER_TOLERANCE = 0.15

export function isAtwaterConsistent(t: MacroTotals, tolerance: number = ATWATER_TOLERANCE): boolean {
  return atwaterDiscrepancy(t) <= tolerance
}

/** Whether to escalate to a stronger model / multi-sample pass. Tunable. */
export function needsEscalation(confidence: Confidence, questionCount: number): boolean {
  return confidence !== 'high' || questionCount > 0
}

export interface Sample extends MacroTotals {
  confidence?: Confidence
}

export interface AggregateResult {
  /** Median sample (robust central estimate). */
  estimate: MacroTotals
  /** Coefficient of variation of calories across samples (0 = identical). */
  calorieCV: number
  /** Confidence derived from cross-sample agreement, not the model's claim. */
  derivedConfidence: Confidence
  sampleCount: number
}

/**
 * Aggregate N samples of the same meal: take the per-field median as the
 * estimate and derive confidence from how tightly the samples agree on
 * calories. Tight agreement across independent samples is a far better
 * uncertainty signal than the model's self-reported confidence.
 */
export function aggregateSamples(
  samples: Sample[],
  opts: { highCV?: number; lowCV?: number } = {},
): AggregateResult {
  const highCV = opts.highCV ?? 0.1 // ≤10% spread → high confidence
  const lowCV = opts.lowCV ?? 0.3 // >30% spread → low confidence
  if (samples.length === 0) {
    return { estimate: { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }, calorieCV: 0, derivedConfidence: 'low', sampleCount: 0 }
  }
  const estimate: MacroTotals = {
    calories: median(samples.map((s) => s.calories)),
    proteinG: median(samples.map((s) => s.proteinG)),
    carbsG: median(samples.map((s) => s.carbsG)),
    fatG: median(samples.map((s) => s.fatG)),
  }
  const calorieCV = coefficientOfVariation(samples.map((s) => s.calories))
  let derivedConfidence: Confidence = 'medium'
  if (samples.length >= 2) {
    if (calorieCV <= highCV) derivedConfidence = 'high'
    else if (calorieCV > lowCV) derivedConfidence = 'low'
  }
  return { estimate, calorieCV, derivedConfidence, sampleCount: samples.length }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const m = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  return Math.round(m)
}

function coefficientOfVariation(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  if (mean <= 0) return 0
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length
  return Math.sqrt(variance) / mean
}
