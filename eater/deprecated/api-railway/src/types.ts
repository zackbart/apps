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

export type ClarificationQuestion = {
  id: string
  question: string
  options: string[]
  assumed: string
  itemIndex?: number
}

export type AnalyzeResponse = {
  name: string
  items: MealItem[]
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG?: number
  confidence: 'low' | 'medium' | 'high'
  questions: ClarificationQuestion[]
  saved: boolean
  id?: string
  createdAt?: string
  mealType?: 'breakfast' | 'lunch' | 'dinner' | 'snack' | null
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

// Challenges
export type ChallengeType = 'logging_streak' | 'protein_target'

export type ChallengeCriteria = {
  type: ChallengeType
  targetDays: number
  totalDays?: number
  targetG?: number // protein_target only
}

export type Challenge = {
  id: string
  name: string
  description: string
  criteria: ChallengeCriteria
  startDate: string // YYYY-MM-DD
  endDate: string // YYYY-MM-DD
  createdAt: string // ISO 8601
}

export type ChallengeParticipant = {
  id: string
  challengeId: string
  userId: string
  joinedAt: string // ISO 8601
  completed: boolean
  completedAt: string | null
}

export type ChallengeProgress = {
  challenge: Challenge
  joined: boolean
  joinedAt: string | null
  completed: boolean
  completedAt: string | null
  progress: {
    qualifyingDays: number
    targetDays: number
    totalDays: number
    daysElapsed: number
    details: Array<{ date: string; met: boolean }>
  } | null
}

// Hono context variables. `userId` is set by auth middleware; `log` is the
// per-request evlog wide-event logger attached by the evlog() middleware.
import type { RequestLogger } from 'evlog'

export type AuthEnv = {
  Variables: {
    userId: string
    log: RequestLogger
  }
}
