export type MealItem = {
  name: string
  quantity: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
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
  confidence: 'low' | 'medium' | 'high'
  questions: ClarificationQuestion[]
  saved: boolean
  id?: string
  createdAt?: string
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

export type Connection = {
  id: string
  userId: string
  provider: 'strava'
  accessToken: string
  refreshToken: string
  expiresAt: number
  athleteId: string
  lastSyncedAt: string | null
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

// Hono context variables set by auth middleware
export type AuthEnv = {
  Variables: {
    userId: string
  }
}
