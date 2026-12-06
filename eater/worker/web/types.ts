export type Confidence = 'low' | 'medium' | 'high'
export type WeightUnit = 'lb' | 'kg'

export interface Nutrition {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
}

export interface MealItem extends Nutrition {
  name: string
  quantity: string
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

export interface MealRecord extends Nutrition {
  id: string
  name: string
  description: string | null
  confidence: Confidence
  mealType: string | null
  consumedAt: string
  consumedDate: string
  createdAt: string
  updatedAt: string | null
  photoPath: string | null
  items: MealItem[]
}

export type DraftView = MealAnalysis & Nutrition & { id: string }
export type SavedResult = { status: 'saved'; meal: MealRecord; questions: MealQuestion[] }
export type DraftResult = { status: 'needs_clarification'; draft: DraftView }

export interface Goals {
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  fiberG: number | null
}

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'

export interface MealPatch {
  name?: string
  mealType?: MealType | null
  consumedAt?: string
  items?: MealItem[]
}

export interface SettingsPatch {
  displayName?: string
  weightUnit?: WeightUnit
  goals?: Partial<Goals>
}

export interface Settings {
  displayName: string | null
  weightUnit: WeightUnit
  goals: Goals
}

export interface ShareFields {
  name: boolean
  photo: boolean
  calories: boolean
  macros: boolean
  day: boolean
}

export interface ShareRules extends ShareFields {
  meals: 'all' | 'manual' | 'never'
}

export interface Weight { date: string; kg: number; lb: number }
