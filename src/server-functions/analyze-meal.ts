import { createServerFn } from '@tanstack/react-start'
import Anthropic from '@anthropic-ai/sdk'
import { db } from '../db'
import { meals } from '../db/schema'

export type MacroResult = {
  name: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  confidence: 'low' | 'medium' | 'high'
  portion_notes: string
}

export type AnalyzeMealInput = {
  imageBase64: string
  mimeType: string
  description: string
}

const SYSTEM_PROMPT = `You are a professional nutritionist and dietitian with expertise in food identification and macronutrient analysis. Your role is to analyze food photos and text descriptions to provide accurate nutritional estimates.

When analyzing a food item:
1. First, carefully examine the image and description to identify the food
2. Estimate the portion size based on visual cues (plate size, utensils, food density, typical serving sizes)
3. Calculate macronutrients based on that portion estimate
4. Provide a confidence level based on how clearly identifiable the food and portion size are

Always respond with valid JSON only, no markdown, no explanation outside the JSON object.`

function buildUserPrompt(description: string): string {
  return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

First, reason about the portion size based on what you can see in the image - look for visual cues like plate size, utensils, or other reference objects.

Then estimate the macronutrients for the identified portion.

Respond with ONLY a JSON object in this exact format:
{
  "name": "descriptive name of the food",
  "calories": <number>,
  "protein_g": <number>,
  "carbs_g": <number>,
  "fat_g": <number>,
  "confidence": "low" | "medium" | "high",
  "portion_notes": "explanation of portion size reasoning and how you estimated it"
}`
}

export const analyzeMeal = createServerFn({ method: 'POST' }).handler(
  async ({ data }: { data: AnalyzeMealInput }) => {
    const apiKey = process.env['ANTHROPIC_API_KEY']
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not set')
    }

    const client = new Anthropic({ apiKey })

    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: data.mimeType as
                  | 'image/jpeg'
                  | 'image/png'
                  | 'image/gif'
                  | 'image/webp',
                data: data.imageBase64,
              },
            },
            {
              type: 'text',
              text: buildUserPrompt(data.description),
            },
          ],
        },
      ],
    })

    const textContent = response.content.find((c) => c.type === 'text')
    if (!textContent || textContent.type !== 'text') {
      throw new Error('No text response from Anthropic API')
    }

    let result: MacroResult
    try {
      const cleaned = textContent.text
        .replace(/^```(?:json)?\s*/m, '')
        .replace(/\s*```$/m, '')
        .trim()
      result = JSON.parse(cleaned) as MacroResult
    } catch {
      throw new Error(
        `Failed to parse AI response as JSON: ${textContent.text}`,
      )
    }

    const [saved] = await db
      .insert(meals)
      .values({
        name: result.name,
        description: data.description || null,
        calories: result.calories,
        proteinG: result.protein_g,
        carbsG: result.carbs_g,
        fatG: result.fat_g,
        confidence: result.confidence,
        portionNotes: result.portion_notes,
      })
      .returning()

    return { ...result, id: saved!.id, createdAt: saved!.createdAt }
  })
