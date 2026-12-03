import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NUTRITION_TABLE } from '../../api/src/lib/nutrition-table'

const here = dirname(fileURLToPath(import.meta.url))
const destination = resolve(here, '../migrations/0002_nutrition_seed.sql')
const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`
const statements = NUTRITION_TABLE.map(
  (food) =>
    `INSERT OR REPLACE INTO nutrition_foods (name, calories_per_100g, protein_g_per_100g, carbs_g_per_100g, fat_g_per_100g, fiber_g_per_100g, aliases_json, source) VALUES (${sqlString(food.name)}, ${food.calories}, ${food.proteinG}, ${food.carbsG}, ${food.fatG}, ${food.fiberG}, ${sqlString(JSON.stringify(food.aliases ?? []))}, 'USDA');`,
)
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, `${statements.join('\n')}\n`)
console.log(`Wrote ${NUTRITION_TABLE.length} foods to ${destination}`)
