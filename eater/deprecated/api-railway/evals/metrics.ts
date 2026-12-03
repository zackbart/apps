/**
 * Pure metric functions for the Stage-1 calorie-accuracy eval harness.
 *
 * No I/O, no dependencies beyond the Node stdlib (in fact, nothing is imported).
 * Everything here is a deterministic function of its inputs so it can be unit
 * tested with hand-computed expected values.
 *
 * Metric definitions:
 *  - MAE  (Mean Absolute Error): mean of |estimate - truth|, in the unit of the
 *    nutrient (kcal or grams). Lower is better; 0 is perfect.
 *  - MAPE (Mean Absolute Percentage Error): mean of |estimate - truth| / |truth|,
 *    expressed as a percent. Per the research doc, MAPE is the honest dispersion
 *    metric (signed % differences cancel out and hide per-meal error). Records
 *    whose ground truth is 0 are *excluded* from the MAPE numerator/denominator
 *    (division by zero is undefined), and the count of excluded records is
 *    reported so the metric stays honest.
 *  - pctWithin: fraction of meals whose estimate is within ±tolerancePct of truth.
 *  - calibration: buckets records by the model's self-reported confidence and
 *    reports per-bucket calorie error. The research doc warns LLM confidence is
 *    typically overconfident/miscalibrated, so this table is the direct check.
 */

export type Confidence = 'low' | 'medium' | 'high'

export type Nutrients = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
}

export type EvalRecord = {
  fixtureId: string
  estimate: Nutrients
  groundTruth: Nutrients
  confidence: Confidence
}

export type MapeResult = {
  /** MAPE as a percent (e.g. 12.5 means 12.5%). null when no usable records. */
  value: number | null
  /** Records included in the computation (ground truth !== 0). */
  included: number
  /** Records excluded because ground truth was 0 (MAPE undefined for those). */
  excludedZeroTruth: number
}

export type NutrientStats = {
  mae: number | null
  mape: MapeResult
}

export type CalibrationBucket = {
  confidence: Confidence
  count: number
  /** Calorie MAE within this bucket. null when the bucket is empty. */
  calorieMae: number | null
  /** Calorie MAPE within this bucket. */
  calorieMape: MapeResult
  /** Fraction (0..1) of bucket meals within ±10% on calories. null when empty. */
  pctWithin10: number | null
  /** Fraction (0..1) of bucket meals within ±20% on calories. null when empty. */
  pctWithin20: number | null
}

export type Summary = {
  total: number
  perNutrient: {
    calories: NutrientStats
    proteinG: NutrientStats
    carbsG: NutrientStats
    fatG: NutrientStats
  }
  caloriesWithin10Pct: number | null
  caloriesWithin20Pct: number | null
  calibration: CalibrationBucket[]
}

const NUTRIENT_KEYS = ['calories', 'proteinG', 'carbsG', 'fatG'] as const
type NutrientKey = (typeof NUTRIENT_KEYS)[number]

const CONFIDENCE_ORDER: Confidence[] = ['high', 'medium', 'low']

function mean(xs: number[]): number | null {
  if (xs.length === 0) return null
  let sum = 0
  for (const x of xs) sum += x
  return sum / xs.length
}

/**
 * Mean Absolute Error between paired estimates and truths.
 * Returns null for empty input. Throws if the arrays differ in length.
 */
export function mae(estimates: number[], truths: number[]): number | null {
  if (estimates.length !== truths.length) {
    throw new Error(`mae: length mismatch (${estimates.length} vs ${truths.length})`)
  }
  const errs = estimates.map((e, i) => Math.abs(e - truths[i]!))
  return mean(errs)
}

/**
 * Mean Absolute Percentage Error, expressed as a percent.
 * Records with truth === 0 are excluded (percentage is undefined there) and
 * counted in `excludedZeroTruth`. Returns value: null when nothing is usable.
 */
export function mape(estimates: number[], truths: number[]): MapeResult {
  if (estimates.length !== truths.length) {
    throw new Error(`mape: length mismatch (${estimates.length} vs ${truths.length})`)
  }
  const pctErrs: number[] = []
  let excludedZeroTruth = 0
  for (let i = 0; i < estimates.length; i++) {
    const truth = truths[i]!
    if (truth === 0) {
      excludedZeroTruth++
      continue
    }
    pctErrs.push((Math.abs(estimates[i]! - truth) / Math.abs(truth)) * 100)
  }
  const value = mean(pctErrs)
  return { value, included: pctErrs.length, excludedZeroTruth }
}

/**
 * Fraction (0..1) of paired estimates within ±tolerancePct of their truth.
 * tolerancePct is a percent (e.g. 10 for ±10%). Records with truth === 0 are
 * counted as "within" only when the estimate is also exactly 0 (exact match);
 * otherwise they count as a miss. Returns null for empty input.
 */
export function pctWithin(
  estimates: number[],
  truths: number[],
  tolerancePct: number,
): number | null {
  if (estimates.length !== truths.length) {
    throw new Error(`pctWithin: length mismatch (${estimates.length} vs ${truths.length})`)
  }
  if (estimates.length === 0) return null
  let hits = 0
  for (let i = 0; i < estimates.length; i++) {
    const truth = truths[i]!
    const est = estimates[i]!
    if (truth === 0) {
      if (est === 0) hits++
      continue
    }
    const pctErr = (Math.abs(est - truth) / Math.abs(truth)) * 100
    if (pctErr <= tolerancePct) hits++
  }
  return hits / estimates.length
}

function nutrientStats(records: EvalRecord[], key: NutrientKey): NutrientStats {
  const estimates = records.map((r) => r.estimate[key])
  const truths = records.map((r) => r.groundTruth[key])
  return {
    mae: mae(estimates, truths),
    mape: mape(estimates, truths),
  }
}

/**
 * Bucket records by self-reported confidence and report per-bucket calorie error.
 * Always returns all three buckets (high/medium/low) in a stable order, even
 * when empty, so reports line up across runs.
 */
export function calibration(records: EvalRecord[]): CalibrationBucket[] {
  return CONFIDENCE_ORDER.map((confidence) => {
    const bucket = records.filter((r) => r.confidence === confidence)
    const estimates = bucket.map((r) => r.estimate.calories)
    const truths = bucket.map((r) => r.groundTruth.calories)
    return {
      confidence,
      count: bucket.length,
      calorieMae: mae(estimates, truths),
      calorieMape: mape(estimates, truths),
      pctWithin10: pctWithin(estimates, truths, 10),
      pctWithin20: pctWithin(estimates, truths, 20),
    }
  })
}

/**
 * Roll up a full set of eval records into the headline report:
 * per-nutrient MAE/MAPE, % of meals within ±10%/±20% on calories, and the
 * confidence-vs-error calibration table.
 */
export function summarize(records: EvalRecord[]): Summary {
  const calEstimates = records.map((r) => r.estimate.calories)
  const calTruths = records.map((r) => r.groundTruth.calories)
  return {
    total: records.length,
    perNutrient: {
      calories: nutrientStats(records, 'calories'),
      proteinG: nutrientStats(records, 'proteinG'),
      carbsG: nutrientStats(records, 'carbsG'),
      fatG: nutrientStats(records, 'fatG'),
    },
    caloriesWithin10Pct: pctWithin(calEstimates, calTruths, 10),
    caloriesWithin20Pct: pctWithin(calEstimates, calTruths, 20),
    calibration: calibration(records),
  }
}
