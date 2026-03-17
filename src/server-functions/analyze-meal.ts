import { createServerFn } from '@tanstack/react-start'
import Anthropic from '@anthropic-ai/sdk'
import { db } from '../db'
import { collection, addDoc } from 'firebase/firestore'
import { getSessionUser } from './auth'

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
  imageBase64?: string
  mimeType?: string
  description: string
}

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
  "portion_notes": "explanation of portion size reasoning and how you estimated it"
}`

function buildUserPrompt(description: string, hasImage: boolean): string {
  if (hasImage) {
    return `Analyze this food photo${description ? ` (described as: "${description}")` : ''}.

First, reason about the portion size based on what you can see in the image - look for visual cues like plate size, utensils, or other reference objects.

Then estimate the macronutrients for the identified portion.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
  }

  return `Analyze this meal based on the description: "${description}".

Reason about a typical portion size for this meal, considering standard serving sizes and common preparations.

Then estimate the macronutrients for that portion.

Respond with ONLY a JSON object in this exact format:
${JSON_FORMAT}`
}

export const analyzeMeal = createServerFn({ method: 'POST' })
  .inputValidator((data: AnalyzeMealInput) => data)
  .handler(async ({ data }) => {
    const user = await getSessionUser()
    if (!user) {
      throw new Error('Not authenticated')
    }

    const apiKey = process.env['ANTHROPIC_API_KEY']
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not set')
    }

    if (!data.imageBase64 && !data.description.trim()) {
      throw new Error('Provide an image or a description.')
    }

    const client = new Anthropic({ apiKey })

    const hasImage = !!data.imageBase64
    const userContent: Anthropic.MessageParam['content'] = hasImage
      ? [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: (data.mimeType ?? 'image/jpeg') as
                | 'image/jpeg'
                | 'image/png'
                | 'image/gif'
                | 'image/webp',
              data: data.imageBase64!,
            },
          },
          {
            type: 'text',
            text: buildUserPrompt(data.description, true),
          },
        ]
      : [{ type: 'text', text: buildUserPrompt(data.description, false) }]

    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent }],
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

    const createdAt = new Date().toISOString()

    const docRef = await addDoc(collection(db, 'meals'), {
      userId: user.userId,
      name: result.name,
      description: data.description || null,
      calories: result.calories,
      proteinG: result.protein_g,
      carbsG: result.carbs_g,
      fatG: result.fat_g,
      confidence: result.confidence,
      portionNotes: result.portion_notes,
      createdAt,
    })

    return { ...result, id: docRef.id, createdAt }
  })
