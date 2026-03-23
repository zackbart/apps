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

export type ApiToken = {
  id: string
  userId: string
  tokenHash: string
  label: string
  createdAt: string
}
