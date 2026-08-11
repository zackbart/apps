export function parseJson<T = Record<string, unknown>>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

export function mealRow(row: Record<string, unknown>, items: unknown[] = []): Record<string, unknown> {
  const extra = parseJson<Record<string, unknown>>(row.data_json, {})
  return {
    ...extra,
    id: row.id,
    userId: row.user_id,
    name: row.name,
    description: row.description,
    calories: row.calories,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
    confidence: row.confidence,
    portionNotes: row.portion_notes,
    mealType: row.meal_type,
    consumedAt: row.consumed_at,
    consumedDate: row.consumed_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items,
  }
}

export function mealItemRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    name: row.name,
    quantity: row.quantity,
    calories: row.calories,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
  }
}

export function mergedDataRow(row: Record<string, unknown>, columns: Record<string, string>): Record<string, unknown> {
  const result = parseJson<Record<string, unknown>>(row.data_json, {})
  for (const [column, field] of Object.entries(columns)) {
    if (row[column] !== null && row[column] !== undefined) result[field] = row[column]
  }
  return result
}
