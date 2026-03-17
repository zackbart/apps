import { sql } from 'drizzle-orm'
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const meals = sqliteTable('meals', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  createdAt: text('created_at')
    .notNull()
    .default(sql`(datetime('now'))`),
  name: text('name').notNull(),
  description: text('description'),
  calories: real('calories').notNull(),
  proteinG: real('protein_g').notNull(),
  carbsG: real('carbs_g').notNull(),
  fatG: real('fat_g').notNull(),
  confidence: text('confidence', { enum: ['low', 'medium', 'high'] }).notNull(),
  portionNotes: text('portion_notes'),
})

export type Meal = typeof meals.$inferSelect
export type NewMeal = typeof meals.$inferInsert
