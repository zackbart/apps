import { z } from 'zod'

const healthDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  activeKcal: z.number().int().nonnegative().max(20_000).nullable().optional(),
  steps: z.number().int().nonnegative().max(200_000).nullable().optional(),
  updatedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
}).strict()

const healthProfileSchema = z.object({
  weightKg: z.number().positive().max(500).optional(),
  heightCm: z.number().positive().max(300).optional(),
  age: z.number().int().positive().max(130).optional(),
  biologicalSex: z.enum(['male', 'female']).optional(),
  updatedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
}).strict()

// This is the complete HealthKit sync surface. The iOS app reads these values
// and never writes to HealthKit. It derives age on-device and never sends DOB.
export const healthSyncSchema = z.object({
  dailyHealth: z.array(healthDaySchema).min(1).max(31),
  profile: healthProfileSchema,
}).strict().superRefine((value, context) => {
  const dates = new Set<string>()
  for (const [index, day] of value.dailyHealth.entries()) {
    if (dates.has(day.date)) {
      context.addIssue({ code: 'custom', path: ['dailyHealth', index, 'date'], message: 'Dates must be unique' })
    }
    dates.add(day.date)
  }
})
