import Anthropic from '@anthropic-ai/sdk'

const apiKey = process.env['ANTHROPIC_API_KEY']
if (!apiKey) {
  console.error('Set ANTHROPIC_API_KEY in .env')
  process.exit(1)
}

const client = new Anthropic({ apiKey })

const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and/or text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. Identify the food from the image and/or description
2. Estimate the portion size based on visual cues (if image provided) or typical serving sizes (if text only)
3. Calculate macronutrients based on that portion estimate
4. Provide a confidence level based on how clearly identifiable the food and portion size are

Always respond with valid JSON only, no markdown, no explanation outside the JSON object.`

const JSON_FORMAT = `{
  "name": "descriptive name of the food",
  "calories": <number>,
  "protein_g": <number>,
  "carbs_g": <number>,
  "fat_g": <number>,
  "confidence": "low" | "medium" | "high",
  "portion_notes": "explanation of portion size reasoning"
}`

const TEST_MEALS = [
  'grilled chicken breast with steamed broccoli and brown rice',
  'two slices of pepperoni pizza from Dominos',
  'a large McDonalds Big Mac meal with medium fries and a coke',
  'greek yogurt with blueberries and granola',
  'pad thai with shrimp from a restaurant',
]

const MODELS = ['claude-sonnet-4-6', 'claude-haiku-4-5-20251001'] as const

type Result = {
  name: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  confidence: string
  portion_notes: string
}

async function analyze(model: string, description: string) {
  const start = performance.now()
  const response = await client.messages.create({
    model,
    max_tokens: 512,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: `Analyze this meal based on the description: "${description}".\n\nReason about a typical portion size for this meal, considering standard serving sizes and common preparations.\n\nThen estimate the macronutrients for that portion.\n\nRespond with ONLY a JSON object in this exact format:\n${JSON_FORMAT}`,
      },
    ],
  })
  const elapsed = Math.round(performance.now() - start)

  const text = response.content.find((c) => c.type === 'text')
  if (!text || text.type !== 'text') return { error: 'No text response', elapsed }

  try {
    const cleaned = text.text
      .replace(/^```(?:json)?\s*/m, '')
      .replace(/\s*```$/m, '')
      .trim()
    const result = JSON.parse(cleaned) as Result
    return {
      result,
      elapsed,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    }
  } catch {
    return { error: `JSON parse failed: ${text.text.slice(0, 100)}`, elapsed }
  }
}

console.log('='.repeat(80))
console.log('MODEL COMPARISON: Sonnet 4.6 vs Haiku 4.5')
console.log('='.repeat(80))
console.log()

for (const meal of TEST_MEALS) {
  console.log(`Meal: "${meal}"`)
  console.log('-'.repeat(70))

  for (const model of MODELS) {
    const label = model.includes('sonnet') ? 'Sonnet 4.6' : 'Haiku 4.5 '
    const res = await analyze(model, meal)

    if ('error' in res) {
      console.log(`  ${label}  ❌ ${res.error} (${res.elapsed}ms)`)
    } else {
      const r = res.result
      console.log(
        `  ${label}  ${r.calories} kcal | P:${r.protein_g}g C:${r.carbs_g}g F:${r.fat_g}g | ${r.confidence} | ${res.elapsed}ms | ${res.inputTokens}+${res.outputTokens} tokens`,
      )
    }
  }
  console.log()
}
