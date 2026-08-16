export const CALORIES_PER_STEP = 0.035

export function stepsToCalories(steps: number): number {
  return Math.round(steps * CALORIES_PER_STEP)
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function bmrFromSettings(settings: Record<string, unknown> | null): number | null {
  if (!settings) return null
  const weight = settings.latestWeightKg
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
}): { budget: number | null; basal: number | null; basalSource: 'bmr' | 'none'; activeEnergy: number; activitySource: 'healthkit' | 'steps' | 'none' } {
  const estimatedBmr = bmrFromSettings(input.settings)
  const stepsEnergy = Math.max(0, input.steps ?? 0) * CALORIES_PER_STEP
  const healthEnergy = Math.max(0, input.activityCalories ?? 0)
  const activeEnergy = healthEnergy > 0 ? healthEnergy : stepsEnergy
  return {
    budget: estimatedBmr == null ? null : Math.round(estimatedBmr + activeEnergy),
    basal: estimatedBmr == null ? null : Math.round(estimatedBmr),
    basalSource: estimatedBmr == null ? 'none' : 'bmr',
    activeEnergy: Math.round(activeEnergy),
    activitySource: activeEnergy === 0 ? 'none' : healthEnergy > 0 ? 'healthkit' : 'steps',
  }
}

export function computeEffectiveBudget(input: {
  settings: Record<string, unknown> | null
  healthSteps?: number | null
  activityCalories?: number | null
}): ReturnType<typeof computeBudget> {
  const manualSteps = typeof input.settings?.dailySteps === 'number' && Number.isFinite(input.settings.dailySteps)
    ? input.settings.dailySteps
    : null
  return computeBudget({
    settings: input.settings,
    steps: input.healthSteps ?? manualSteps,
    activityCalories: input.activityCalories ?? null,
  })
}

export function budgetSourceFor(result: ReturnType<typeof computeBudget>): 'none' | 'healthkit' | 'steps' | 'bmr' {
  if (result.budget == null) return 'none'
  if (result.activitySource === 'healthkit') return 'healthkit'
  if (result.activitySource === 'steps') return 'steps'
  return 'bmr'
}
