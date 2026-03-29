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
