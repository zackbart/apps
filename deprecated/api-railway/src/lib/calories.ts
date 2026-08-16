// ---------------------------------------------------------------------------
// Calorie budget math
//
// Budget = basal (BMR) + active energy. Historically the baseline was the crude
// `1500 + steps × 0.035`, which (a) ignores the user's actual body and (b) gets
// stacked on top of Strava/Health activity burns — double-counting the same
// movement. This module derives a real BMR from body stats when available and
// combines activity sources without double-counting.
// ---------------------------------------------------------------------------

/** Flat fallback basal when no body stats are available (legacy proxy). */
export const FLAT_BMR = 1500
/** Active kcal per step (incidental walking). */
export const CALORIES_PER_STEP = 0.035

export type BiologicalSex = 'male' | 'female'

export interface BodyStats {
  weightKg?: number | null
  heightCm?: number | null
  age?: number | null
  biologicalSex?: BiologicalSex | null
  /** Optional — enables the more accurate Katch-McArdle equation. */
  leanBodyMassKg?: number | null
  bodyFatPercentage?: number | null
}

/**
 * Legacy step→calorie estimate (basal proxy + step activity in one number).
 * Kept for the /settings/steps display contract; budget math uses computeBudget.
 */
export function stepsToCalories(steps: number): number {
  return Math.round(FLAT_BMR + steps * CALORIES_PER_STEP)
}

/** Just the active-energy contribution from steps (no basal). */
export function stepsActiveEnergy(steps: number): number {
  if (!Number.isFinite(steps) || steps <= 0) return 0
  return steps * CALORIES_PER_STEP
}

/**
 * Mifflin-St Jeor BMR — the modern standard, within ~10% of measured RMR for
 * ~82% of non-obese adults. Returns null if any required input is missing.
 *   Men:   10·W + 6.25·H − 5·age + 5
 *   Women: 10·W + 6.25·H − 5·age − 161
 */
export function mifflinStJeorBMR(stats: BodyStats): number | null {
  const { weightKg, heightCm, age, biologicalSex } = stats
  if (
    !isPositive(weightKg) ||
    !isPositive(heightCm) ||
    !isPositive(age) ||
    (biologicalSex !== 'male' && biologicalSex !== 'female')
  ) {
    return null
  }
  const base = 10 * weightKg! + 6.25 * heightCm! - 5 * age!
  return biologicalSex === 'male' ? base + 5 : base - 161
}

/**
 * Katch-McArdle BMR (370 + 21.6·LBM) — more accurate for lean/muscular users,
 * but requires lean body mass. Derives LBM from body-fat % + weight if needed.
 * Returns null when lean mass can't be determined.
 */
export function katchMcArdleBMR(stats: BodyStats): number | null {
  let lbm = stats.leanBodyMassKg ?? null
  if (!isPositive(lbm) && isPositive(stats.weightKg) && isPositive(stats.bodyFatPercentage)) {
    const fatFraction = stats.bodyFatPercentage! > 1 ? stats.bodyFatPercentage! / 100 : stats.bodyFatPercentage!
    if (fatFraction > 0 && fatFraction < 1) {
      lbm = stats.weightKg! * (1 - fatFraction)
    }
  }
  if (!isPositive(lbm)) return null
  return 370 + 21.6 * lbm!
}

/**
 * Best available BMR from body stats: Katch-McArdle when body composition is
 * known (more accurate), else Mifflin-St Jeor, else null (caller falls back).
 */
export function bmrFromBodyStats(stats: BodyStats | null | undefined): number | null {
  if (!stats) return null
  return katchMcArdleBMR(stats) ?? mifflinStJeorBMR(stats)
}

export interface BudgetInput {
  bodyStats?: BodyStats | null
  dailySteps?: number | null
  /** Summed activity burns (Strava / Health workouts) for the day. */
  activityCalories?: number | null
}

export interface BudgetResult {
  budget: number
  basal: number
  basalSource: 'bmr' | 'flat'
  activeEnergy: number
  activitySource: 'burns' | 'steps' | 'none'
}

/**
 * Unified daily calorie budget = basal + active energy, without double-counting.
 *
 * basal:  real BMR from body stats when available, else the flat 1500 proxy.
 * active: a SINGLE activity signal — we take max(measured burns, step-derived
 *         estimate) rather than summing them, because day-step energy and
 *         Strava/Health activity overlap (your run's steps are counted in both).
 *         For step-only or burns-only days this matches the previous total. On
 *         days with BOTH steps and a separate workout burn, the budget is now
 *         LOWER than the old `1500 + steps + burns` — that reduction is the
 *         intended de-duplication, not a regression.
 */
export function computeBudget(input: BudgetInput): BudgetResult {
  const steps = input.dailySteps ?? 0
  const burns = input.activityCalories ?? 0

  const bmr = bmrFromBodyStats(input.bodyStats)
  const basal = bmr ?? FLAT_BMR
  const basalSource: 'bmr' | 'flat' = bmr != null ? 'bmr' : 'flat'

  const stepEnergy = stepsActiveEnergy(steps)
  const measuredBurns = Number.isFinite(burns) && burns > 0 ? burns : 0

  let activeEnergy = 0
  let activitySource: 'burns' | 'steps' | 'none' = 'none'
  if (measuredBurns > 0 || stepEnergy > 0) {
    if (measuredBurns >= stepEnergy) {
      activeEnergy = measuredBurns
      activitySource = 'burns'
    } else {
      activeEnergy = stepEnergy
      activitySource = 'steps'
    }
  }

  return {
    budget: Math.round(basal + activeEnergy),
    basal: Math.round(basal),
    basalSource,
    activeEnergy: Math.round(activeEnergy),
    activitySource,
  }
}

/**
 * Pull body stats out of a user_settings document. The keys must match what the
 * iOS app actually writes from HealthKit (ios/.../HealthKitService.swift
 * `syncBodyMetrics`): `latestWeightKg`, `latestBodyFatPct` (0–100), and
 * `latestLeanMassKg` are the snapshot fields; `heightCm`, `age`, and
 * `biologicalSex` are written alongside them. Absent fields → null → flat-BMR
 * fallback. (Earlier this read `bodyMassKg`/`bodyFatPercentage`/`leanBodyMassKg`,
 * which iOS never wrote — so BMR silently never ran.)
 */
export function readBodyStats(settings: Record<string, unknown> | null | undefined): BodyStats | null {
  if (!settings) return null
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const sexRaw = typeof settings.biologicalSex === 'string' ? settings.biologicalSex.toLowerCase() : null
  const biologicalSex: BiologicalSex | null = sexRaw === 'male' || sexRaw === 'female' ? sexRaw : null

  const stats: BodyStats = {
    weightKg: num(settings.latestWeightKg),
    heightCm: num(settings.heightCm),
    age: num(settings.age),
    biologicalSex,
    leanBodyMassKg: num(settings.latestLeanMassKg),
    bodyFatPercentage: num(settings.latestBodyFatPct),
  }
  const hasAny =
    stats.weightKg ||
    stats.heightCm ||
    stats.age ||
    stats.biologicalSex ||
    stats.leanBodyMassKg ||
    stats.bodyFatPercentage
  return hasAny ? stats : null
}

function isPositive(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}
