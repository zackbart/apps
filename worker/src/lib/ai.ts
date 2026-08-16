import { z } from 'zod'
import type { Env, MealAnalysis, MealItem } from '../types'
import { groundItems, nutritionReference } from './nutrition'

const questionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2).max(4),
  assumed: z.string(),
  item_index: z.number().int().nonnegative(),
})
const itemSchema = z.object({
  name: z.string().min(1),
  quantity: z.string().min(1),
  calories: z.number().nonnegative().max(5000),
  protein_g: z.number().nonnegative().max(1000),
  carbs_g: z.number().nonnegative().max(1000),
  fat_g: z.number().nonnegative().max(1000),
  fiber_g: z.number().nonnegative().max(500),
})
const analysisSchema = z.object({
  name: z.string().min(1),
  items: z.array(itemSchema).min(1).max(30),
  confidence: z.enum(['low', 'medium', 'high']),
  questions: z.array(questionSchema).max(3),
  user_provided_values: z.boolean(),
}).superRefine((analysis, context) => {
  analysis.questions.forEach((question, index) => {
    if (!question.options.includes(question.assumed)) {
      context.addIssue({
        code: 'custom',
        path: ['questions', index, 'assumed'],
        message: 'The assumed answer must exactly match one option',
      })
    }
    if (question.item_index >= analysis.items.length) {
      context.addIssue({
        code: 'custom',
        path: ['questions', index, 'item_index'],
        message: 'The item index must identify an analyzed item',
      })
    }
  })
})

// Mirrors analysisSchema above: the wire contract and the validator must
// agree, or the model is free to return output that fails validation.
const jsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1 },
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 1 },
          quantity: { type: 'string', minLength: 1 },
          calories: { type: 'number', minimum: 0, maximum: 5000 },
          protein_g: { type: 'number', minimum: 0, maximum: 1000 },
          carbs_g: { type: 'number', minimum: 0, maximum: 1000 },
          fat_g: { type: 'number', minimum: 0, maximum: 1000 },
          fiber_g: { type: 'number', minimum: 0, maximum: 500 },
        },
        required: ['name', 'quantity', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'],
      },
    },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    questions: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', minLength: 1 },
          question: { type: 'string', minLength: 1 },
          options: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', minLength: 1 } },
          assumed: { type: 'string' },
          item_index: { type: 'integer', minimum: 0 },
        },
        required: ['id', 'question', 'options', 'assumed', 'item_index'],
      },
    },
    user_provided_values: { type: 'boolean' },
  },
  required: ['name', 'items', 'confidence', 'questions', 'user_provided_values'],
} as const

// The model call, its JSON, and its shape are one failure domain: a bad
// response is an upstream problem (502), not an unexplained 500.
export class AnalysisError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'AnalysisError'
    this.cause = cause
  }
}

export const ANALYSIS_ERROR_MESSAGE = 'The analysis service had trouble with this meal. Please try again.'

function systemPrompt(reference: string, final: boolean): string {
  return `You estimate calories and macronutrients for a warm, low-friction food tracker. Identify each visible or described component and estimate its cooked gram weight. Include grams in every quantity string. Count cooking oil, butter, dressing, cheese, and sauces as separate items when likely. Treat readable nutrition labels and values stated by the user as authoritative and set user_provided_values=true.

Use this verified per-100g reference when a food matches. Multiply each value by grams/100. For foods outside it, use conservative nutrition knowledge. Check that calories roughly match protein*4 + carbs*4 + fat*9, except alcohol or authoritative labels.

Useful conversions: 1 oz = 28.35g; 1 cup cooked rice = 186g; 1 large raw or boiled egg = 50g; 1 tbsp oil or butter = 14g; 1 cup cooked pasta = 140g; 1 slice bread = 29g. When the cooking fat for scrambled or fried eggs is stated, estimate each plain egg at about 78 kcal and list the stated fat separately. Use the prepared scrambled/fried egg reference only when cooking fat is unknown; never count the same cooking fat twice.

${reference}

${final ? 'This is a refinement. Return confidence high and no questions.' : `Ask at most three short questions only when an answer could materially change the estimate. Ask about facts the person could have observed or chosen, such as size, count, ingredients, brand, or preparation. Do not ask for calories, macros, nutrient content, or other values you should estimate. Order questions by their likely effect on calories so the first question is the most useful.

Each question must have 2-4 concrete options. The assumed value must exactly equal one option. Use the relevant zero-based item index and keep it within the items array. Use index 0 for a whole-meal question. Use high confidence and no questions only when the whole estimate is dependable.

Good question example: {"id":"q1","question":"What size was the drink?","options":["Small (12 oz)","Medium (16 oz)","Large (20 oz)"],"assumed":"Medium (16 oz)","item_index":0}.`}

Return only JSON in this shape, with no markdown: {"name":"Meal name","items":[{"name":"Food","quantity":"1 serving (100g)","calories":100,"protein_g":10,"carbs_g":10,"fat_g":2,"fiber_g":1}],"confidence":"low|medium|high","questions":[],"user_provided_values":false}.`
}

function userContent(input: { imageBase64?: string; mimeType?: string; description: string; prior?: unknown; answers?: Record<string, string> }): unknown[] {
  const content: unknown[] = []
  if (input.imageBase64) {
    content.push({ type: 'input_image', image_url: `data:${input.mimeType ?? 'image/jpeg'};base64,${input.imageBase64}`, detail: 'high' })
  }
  let text = input.description ? `Meal description: ${input.description}` : 'Analyze the meal in this photo.'
  if (input.prior) text += `\nPrior analysis: ${JSON.stringify(input.prior)}`
  if (input.answers && Object.keys(input.answers).length > 0) text += `\nUser answers: ${JSON.stringify(input.answers)}`
  content.push({ type: 'input_text', text })
  return content
}

function outputText(result: unknown): string {
  if (typeof result === 'string') return result
  if (!result || typeof result !== 'object') throw new Error('AI returned no result')
  const data = result as Record<string, unknown>
  if (typeof data.output_text === 'string') return data.output_text
  if (typeof data.response === 'string') return data.response
  if (Array.isArray(data.choices)) {
    const first = data.choices[0]
    if (first && typeof first === 'object') {
      const message = (first as Record<string, unknown>).message
      if (message && typeof message === 'object' && typeof (message as Record<string, unknown>).content === 'string') {
        return (message as Record<string, unknown>).content as string
      }
    }
  }
  if (Array.isArray(data.output)) {
    for (const output of data.output) {
      if (!output || typeof output !== 'object') continue
      const content = (output as Record<string, unknown>).content
      if (!Array.isArray(content)) continue
      for (const part of content) {
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          return (part as Record<string, unknown>).text as string
        }
      }
    }
  }
  throw new Error('AI returned no structured text')
}

export async function analyzeMeal(
  env: Env,
  input: { imageBase64?: string; mimeType?: string; description: string; prior?: unknown; answers?: Record<string, string> },
): Promise<{ analysis: MealAnalysis; model: string }> {
  const final = !!input.prior
  const reference = await nutritionReference(env.DB)
  const model = final ? env.AI_ESCALATION_MODEL : env.AI_PRIMARY_MODEL
  const inputContent = userContent(input)
  const request = {
    instructions: systemPrompt(reference, final),
    input: input.imageBase64 ? [{ role: 'user', content: inputContent }] : (inputContent[0] as { text: string }).text,
    reasoning: { effort: 'medium' },
    text: {
      verbosity: 'low',
      format: {
        type: 'json_schema',
        name: 'meal_analysis',
        strict: true,
        schema: jsonSchema,
      },
    },
    // Reasoning tokens count against this limit. Leave enough room for a
    // multi-component meal plus the model's hidden reasoning.
    max_output_tokens: 5000,
    store: false,
  }
  const ai = env.AI as unknown as {
    run(model: string, input: unknown, options: unknown): Promise<unknown>
  }
  let parsed: z.infer<typeof analysisSchema>
  try {
    const result = await ai.run(model, request, {
      gateway: { id: 'default', skipCache: true, collectLog: false },
    })
    parsed = analysisSchema.parse(JSON.parse(outputText(result)))
  } catch (error) {
    throw new AnalysisError(error)
  }
  // The snake_case boundary ends here: convert the model's output to the
  // canonical camelCase shape immediately after validation.
  const rounded = parsed.items.map((item): MealItem => ({
    name: item.name,
    quantity: item.quantity,
    calories: Math.round(item.calories),
    proteinG: Math.round(item.protein_g),
    carbsG: Math.round(item.carbs_g),
    fatG: Math.round(item.fat_g),
    fiberG: Math.round(item.fiber_g),
  }))
  const items = await groundItems(env.DB, rounded, parsed.user_provided_values)
  const totals = totalsFor(items)
  const atwater = totals.proteinG * 4 + totals.carbsG * 4 + totals.fatG * 9 - totals.fiberG * 2
  // Macro/calorie disagreement in either direction means the estimate is
  // shaky. With no calories at all, material macros are the disagreement.
  const inconsistent = totals.calories > 0
    ? Math.abs(atwater - totals.calories) > totals.calories * 0.15
    : atwater > 50
  return {
    model,
    analysis: {
      name: parsed.name,
      items,
      confidence: inconsistent ? 'low' : parsed.confidence,
      questions: parsed.questions.map((question) => ({
        id: question.id,
        question: question.question,
        options: question.options,
        assumed: question.assumed,
        itemIndex: question.item_index,
      })),
      userProvidedValues: parsed.user_provided_values,
    },
  }
}

export function totalsFor(items: MealItem[]): { calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number } {
  return items.reduce(
    (sum, item) => ({
      calories: sum.calories + item.calories,
      proteinG: sum.proteinG + item.proteinG,
      carbsG: sum.carbsG + item.carbsG,
      fatG: sum.fatG + item.fatG,
      fiberG: sum.fiberG + item.fiberG,
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 },
  )
}
