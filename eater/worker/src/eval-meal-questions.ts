import { analyzeMeal } from './lib/ai'
import type { Env } from './types'

const defaultScenarios = [
  'vanilla latte',
  'large vanilla latte with oat milk and sugar-free vanilla syrup',
  'chicken salad',
  'two fried eggs cooked in one teaspoon of butter',
  'Big Mac',
  'protein shake with one scoop of whey and 12 ounces of whole milk',
  'one serving from a nutrition label: 240 calories, 8g protein, 36g carbs, and 7g fat',
  'a bowl of pasta with tomato sauce',
]

async function descriptions(request: Request): Promise<string[]> {
  if (request.method !== 'POST') return defaultScenarios
  const body = await request.json<{ descriptions?: unknown }>().catch(() => null)
  if (!Array.isArray(body?.descriptions)) return defaultScenarios
  const values = body.descriptions.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
  return values.length > 0 ? values : defaultScenarios
}

export default {
  async fetch(request, env): Promise<Response> {
    const results = []
    for (const description of await descriptions(request)) {
      try {
        const result = await analyzeMeal(env, { description })
        results.push({
          description,
          model: result.model,
          name: result.analysis.name,
          confidence: result.analysis.confidence,
          questions: result.analysis.questions,
          items: result.analysis.items,
        })
      } catch (error) {
        results.push({ description, error: error instanceof Error ? error.message : String(error) })
      }
    }
    return Response.json(results, { headers: { 'cache-control': 'no-store' } })
  },
} satisfies ExportedHandler<Env>
