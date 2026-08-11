export interface Env {
  DB: D1Database
  AI: Ai
  FIREBASE_PROJECT_ID: string
  DEFAULT_TIMEZONE: string
  AI_PRIMARY_MODEL: string
  AI_ESCALATION_MODEL: string
  PHOTON_SIGNING_SECRET?: string
  PHOTON_ALLOWED_SENDER?: string
  PHOTON_BRIDGE_SECRET?: string
  PHOTON_EATER_USER_ID?: string
  DEV_AUTH_USER_ID?: string
  DEV_AUTH_TOKEN?: string
}

export interface FirebaseUser {
  uid: string
  email?: string
  name?: string
  picture?: string
}

export interface Variables {
  user: FirebaseUser
  requestId: string
}

export type AppBindings = { Bindings: Env; Variables: Variables }

export type Confidence = 'low' | 'medium' | 'high'

// Canonical camelCase shapes, used everywhere in the Worker and in API
// responses. snake_case exists only at two boundaries: the model's JSON
// output (converted right after validation in lib/ai.ts) and SQLite columns.
export interface MealItem {
  name: string
  quantity: string
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
}

export interface MealQuestion {
  id: string
  question: string
  options: string[]
  assumed: string
  itemIndex?: number | undefined
}

export interface MealAnalysis {
  name: string
  items: MealItem[]
  confidence: Confidence
  questions: MealQuestion[]
  userProvidedValues?: boolean
}
