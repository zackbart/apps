// `fiberG` is optional throughout: ABSENT means "not tracked" (meals logged
// before fiber support, or older clients that don't send it) while `0` means
// "tracked, genuinely zero fiber". Read paths default absent → 0 for display and
// summation. A future change could surface "untracked" distinctly in the UI; for
// now the two collapse to 0 in totals. Keep the field optional, never required.
export type MealItem = {
  name: string
  quantity: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
}

export type Meal = {
  id: string
  userId: string
  createdAt: string
  name: string
  description: string | null
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  confidence: 'low' | 'medium' | 'high'
  portionNotes: string | null
  items?: MealItem[]
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack' | null
}

export type Burn = {
  id: string
  userId: string
  source: 'api' | 'healthkit'
  activityName: string
  calories: number
  durationMinutes: number | null
  createdAt: string
  externalId: string | null
}

export type DayTotals = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  mealCount: number
}

export type DailySummary = {
  id: string
  userId: string
  date: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  mealCount: number
  budget: number
  budgetSource: 'healthkit' | 'steps' | 'none'
  updatedAt: string
}

export type ChallengeType = 'logging_streak' | 'protein_target'

export type ChallengeCriteria = {
  type: ChallengeType
  targetDays: number
  totalDays?: number
  targetG?: number
}

export type Challenge = {
  id: string
  name: string
  description: string
  criteria: ChallengeCriteria
  startDate: string
  endDate: string
  createdAt: string
}

export const WORKOUT_TYPES = [
  'run',
  'walk',
  'hike',
  'cycle',
  'swim',
  'strength',
  'hiit',
  'yoga',
  'pilates',
  'rowing',
  'elliptical',
  'dance',
  'other',
] as const

export type WorkoutType = (typeof WORKOUT_TYPES)[number]

export type PlannedWorkoutStatus = 'planned' | 'completed' | 'skipped'

export type EnduranceTarget = {
  distanceMeters?: number
  targetPaceSecPerMi?: number
  goalTimeSec?: number
  kind?: string
}

export type PlannedSet = {
  targetReps?: number
  targetWeightLb?: number
}

export type PlannedExercise = {
  name: string
  sets: PlannedSet[]
}

export type StrengthPlan = {
  exercises: PlannedExercise[]
}

export type PlannedWorkout = {
  id: string
  userId: string
  date: string // logical day, YYYY-MM-DD in the user's tz
  type: WorkoutType
  estimatedDurationMin?: number
  note?: string
  status: PlannedWorkoutStatus
  matchedBurnId?: string
  suggestedBurnId?: string
  createdAt: string
  completedAt?: string
  plannedTime?: string // HH:MM local intended start time
  enduranceTarget?: EnduranceTarget
  strengthPlan?: StrengthPlan
}
