const BASE_BMR = 1500
const CALORIES_PER_STEP = 0.035

export function stepsToCalories(steps: number): number {
  return Math.round(BASE_BMR + steps * CALORIES_PER_STEP)
}
