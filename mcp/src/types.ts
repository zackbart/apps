export type MealItem = {
  name: string
  quantity: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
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
  confidence: 'low' | 'medium' | 'high'
  portionNotes: string | null
  items?: MealItem[]
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack' | null
}

export type Burn = {
  id: string
  userId: string
  source: 'strava' | 'api' | 'healthkit'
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
}
