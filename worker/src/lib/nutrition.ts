import type { MealItem } from '../types'
import { parseJson } from './db'

interface FoodRow {
  id: number
  name: string
  calories_per_100g: number
  protein_g_per_100g: number
  carbs_g_per_100g: number
  fat_g_per_100g: number
  fiber_g_per_100g: number
  aliases_json: string
}

let cachedFoods: { expiresAt: number; rows: FoodRow[] } | undefined

async function foods(db: D1Database): Promise<FoodRow[]> {
  if (cachedFoods && cachedFoods.expiresAt > Date.now()) return cachedFoods.rows
  const result = await db.prepare('SELECT * FROM nutrition_foods ORDER BY name').all<FoodRow>()
  cachedFoods = { rows: result.results, expiresAt: Date.now() + 5 * 60_000 }
  return result.results
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
}

function parseGrams(quantity: string): number | null {
  const multiplied = quantity.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*g\b/i)
  if (multiplied) return Number(multiplied[1]) * Number(multiplied[2])
  const matches = [...quantity.matchAll(/(\d+(?:\.\d+)?)\s*g\b/gi)].map((match) => Number(match[1]))
  return matches.length > 0 && matches.every((value) => value === matches[0]) ? matches[0]! : null
}

function matchFood(itemName: string, rows: FoodRow[]): FoodRow | null {
  const item = normalize(itemName)
  const candidates = rows.flatMap((row) => {
    const aliases = parseJson<string[]>(row.aliases_json, [])
    return [row.name, ...aliases].map((alias) => ({ key: normalize(alias), row }))
  })
  const exact = candidates.find(({ key }) => key === item)
  if (exact) return exact.row
  const specific = candidates
    .filter(({ key }) => key.includes(' ') && (` ${item} `).includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)[0]
  return specific?.row ?? null
}

export async function nutritionReference(db: D1Database): Promise<string> {
  return (await foods(db))
    .map(
      (food) =>
        `${food.name}: ${food.calories_per_100g} kcal, P ${food.protein_g_per_100g}g, C ${food.carbs_g_per_100g}g, F ${food.fat_g_per_100g}g, fiber ${food.fiber_g_per_100g}g`,
    )
    .join('\n')
}

export async function groundItems(db: D1Database, items: MealItem[], skip: boolean): Promise<MealItem[]> {
  if (skip) return items
  const rows = await foods(db)
  return items.map((item) => {
    const grams = parseGrams(item.quantity)
    const food = matchFood(item.name, rows)
    if (!grams || !food) return item
    const factor = grams / 100
    const expectedCalories = Math.round(food.calories_per_100g * factor)
    if (expectedCalories < 5) return item
    const divergence = Math.abs(expectedCalories - item.calories) / expectedCalories
    if (divergence <= 0.25) return item
    return {
      ...item,
      calories: expectedCalories,
      proteinG: Math.round(food.protein_g_per_100g * factor),
      carbsG: Math.round(food.carbs_g_per_100g * factor),
      fatG: Math.round(food.fat_g_per_100g * factor),
      fiberG: Math.round(food.fiber_g_per_100g * factor),
    }
  })
}
