export interface Env {
  DB: D1Database
  AI: Ai
  FIREBASE_PROJECT_ID: string
  DEFAULT_TIMEZONE: string
  AI_PRIMARY_MODEL: string
  AI_ESCALATION_MODEL: string
  ADMIN_UIDS?: string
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

export interface MealItem {
  name: string
  quantity: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  fiber_g: number
}

export interface MealAnalysis {
  name: string
  items: MealItem[]
  confidence: Confidence
  questions: Array<{
    id: string
    question: string
    options: string[]
    assumed: string
    item_index?: number | undefined
  }>
  portion_notes?: string | undefined
  user_provided_values?: boolean
}
