import { z } from 'zod'

const healthDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  activeKcal: z.number().int().nonnegative().max(20_000).nullable().optional(),
  steps: z.number().int().nonnegative().max(200_000).nullable().optional(),
  updatedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
}).strict()

// This is the complete HealthKit sync surface. The iOS app reads these two
// values and never writes to HealthKit.
export const healthSyncSchema = z.object({
  dailyHealth: z.array(healthDaySchema).min(1).max(31),
}).strict()
