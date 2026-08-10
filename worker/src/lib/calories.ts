export const FLAT_BMR = 1500
export const CALORIES_PER_STEP = 0.035

export function stepsToCalories(steps: number): number {
  return Math.round(FLAT_BMR + steps * CALORIES_PER_STEP)
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function bmrFromSettings(settings: Record<string, unknown> | null): number | null {
  if (!settings) return null
  const weight = settings.latestWeightKg
  const leanMass = settings.latestLeanMassKg
  const bodyFat = settings.latestBodyFatPct
  if (positive(leanMass)) return 370 + 21.6 * leanMass
  if (positive(weight) && positive(bodyFat) && bodyFat < 100) return 370 + 21.6 * weight * (1 - bodyFat / 100)

  const height = settings.heightCm
  const age = settings.age
  const sex = typeof settings.biologicalSex === 'string' ? settings.biologicalSex.toLowerCase() : ''
  if (!positive(weight) || !positive(height) || !positive(age) || (sex !== 'male' && sex !== 'female')) return null
  const base = 10 * weight + 6.25 * height - 5 * age
  return base + (sex === 'male' ? 5 : -161)
}

export function computeBudget(input: {
  settings: Record<string, unknown> | null
  steps?: number | null
  activityCalories?: number | null
}): { budget: number; basal: number; basalSource: 'bmr' | 'flat'; activeEnergy: number; activitySource: 'burns' | 'steps' | 'none' } {
  const estimatedBmr = bmrFromSettings(input.settings)
  const basal = estimatedBmr ?? FLAT_BMR
  const stepsEnergy = Math.max(0, input.steps ?? 0) * CALORIES_PER_STEP
  const burnEnergy = Math.max(0, input.activityCalories ?? 0)
  const activeEnergy = Math.max(stepsEnergy, burnEnergy)
  return {
    budget: Math.round(basal + activeEnergy),
    basal: Math.round(basal),
    basalSource: estimatedBmr == null ? 'flat' : 'bmr',
    activeEnergy: Math.round(activeEnergy),
    activitySource: activeEnergy === 0 ? 'none' : burnEnergy >= stepsEnergy ? 'burns' : 'steps',
  }
}
