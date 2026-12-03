import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  cancelPlannedWorkout,
  completePlannedWorkout,
  getProfile,
  getTodaySummary,
  listDailySummaries,
  listMeals,
  listPlannedWorkouts,
  planWorkout,
  skipPlannedWorkout,
  type ToolCtx,
} from './tools.js'
import { WORKOUT_TYPES } from '../types.js'

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  }
}

export function createMcpServer(ctx: ToolCtx): McpServer {
  // All tools are always registered. (Eater is a single-user personal tool;
  // the read/write scope split added friction without value, so every token
  // gets the full surface — reads and the planned-workout writes alike.)
  const canWrite = true

  const server = new McpServer(
    { name: 'eater', version: '0.1.0' },
    {
      instructions:
        "Access to the user's Eater calorie and macro tracking data. Nutrition history " +
        'is read-only. Use `get_today_summary` for the at-a-glance daily state (calories ' +
        'consumed, budget, macro goals, remaining). Use `list_meals` for history with ' +
        'pagination, `list_daily_summaries` for multi-day trends, and `get_profile` for ' +
        'goal configuration. Planned workouts are the only writable data: ' +
        '`list_planned_workouts` reads scheduled intentions, and `plan_workout`, ' +
        '`complete_planned_workout`, `cancel_planned_workout`, and ' +
        '`skip_planned_workout` manage them. ' +
        'All calories are in kcal, all macros are in grams, all timestamps are ISO 8601 UTC, ' +
        'and workout days are YYYY-MM-DD in the user\'s local timezone.',
    },
  )

  // ── Read tools (scope: read) ──────────────────────────────────────────────

  server.registerTool(
    'get_today_summary',
    {
      title: "Today's nutrition summary",
      description:
        "Get the user's nutrition state for today: calories consumed, calorie budget, " +
        'macro totals, macro goals, and what is remaining. Day boundaries follow the ' +
        "user's local timezone.",
      inputSchema: {},
    },
    async () => jsonResult(await getTodaySummary(ctx)),
  )

  server.registerTool(
    'list_meals',
    {
      title: 'List meals',
      description:
        'List the most recent meals (newest first), each with calories, macros, and items. ' +
        'Supports pagination via `before` (ISO timestamp from a previous nextCursor).',
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe('Default 20, max 100'),
        before: z.string().optional().describe('ISO timestamp; returns meals strictly before this time'),
        after: z.string().optional().describe('ISO timestamp; returns meals at or after this time'),
      },
    },
    async (input) => jsonResult(await listMeals(ctx, input)),
  )

  server.registerTool(
    'list_daily_summaries',
    {
      title: 'List daily summaries',
      description:
        'List per-day rollups (calories, macros, budget) within an optional YYYY-MM-DD range. ' +
        'Newest first.',
      inputSchema: {
        from: z.string().optional().describe('YYYY-MM-DD start of range, inclusive'),
        to: z.string().optional().describe('YYYY-MM-DD end of range, inclusive'),
        limit: z.number().int().min(1).max(365).optional().describe('Default 30, max 365'),
      },
    },
    async (input) => jsonResult(await listDailySummaries(ctx, input)),
  )

  server.registerTool(
    'get_profile',
    {
      title: 'Get profile',
      description: 'Return display name, budget source, and macro goal configuration.',
      inputSchema: {},
    },
    async () => jsonResult(await getProfile(ctx)),
  )

  server.registerTool(
    'list_planned_workouts',
    {
      title: 'List planned workouts',
      description:
        'List the user\'s scheduled (self-authored) workout intentions, soonest first. ' +
        'Optionally filter by status or a YYYY-MM-DD date range.',
      inputSchema: {
        status: z
          .enum(['planned', 'completed', 'skipped'])
          .optional()
          .describe('Filter to a single status'),
        from: z.string().optional().describe('YYYY-MM-DD start of range, inclusive'),
        to: z.string().optional().describe('YYYY-MM-DD end of range, inclusive'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 50, max 200'),
      },
    },
    async (input) => jsonResult(await listPlannedWorkouts(ctx, input)),
  )

  // ── Write tools (scope: write) ────────────────────────────────────────────
  // Only registered when the token carries the `write` scope. Read-only tokens
  // never receive these definitions.
  if (canWrite) {
    server.registerTool(
      'plan_workout',
      {
        title: 'Plan a workout',
        description:
          'Schedule a workout intention for the user. Pick a type and a day. ' +
          'Optionally include an endurance target (distance, target pace, or goal time) ' +
          'and a planned start time (HH:MM local). ' +
          'For strength workouts, optionally include a strengthPlan with ordered exercises, ' +
          'each with target sets, reps, and weight (lb) — the iOS app seeds the live logger from this. ' +
          'This does NOT change the calorie budget — budgets reflect only completed activity. ' +
          'Returns the created planned workout including its id.',
        inputSchema: {
          type: z.enum(WORKOUT_TYPES).describe('Workout type'),
          date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe('YYYY-MM-DD in the user\'s local timezone; defaults to today'),
          estimatedDurationMin: z
            .number()
            .int()
            .min(1)
            .max(1440)
            .optional()
            .describe('Optional estimated duration in minutes'),
          note: z.string().max(500).optional().describe('Optional short note'),
          plannedTime: z
            .string()
            .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
            .optional()
            .describe('HH:MM local intended start time'),
          enduranceTarget: z
            .object({
              distanceMeters: z.number().positive().optional(),
              targetPaceSecPerMi: z.number().int().positive().optional(),
              goalTimeSec: z.number().int().positive().optional(),
              kind: z.enum(['easy', 'tempo', 'intervals', 'long', 'race']).optional(),
            })
            .optional()
            .describe('Endurance target for a run/ride/walk'),
          strengthPlan: z
            .object({
              exercises: z
                .array(
                  z.object({
                    name: z.string().min(1),
                    sets: z
                      .array(
                        z
                          .object({
                            targetReps: z.number().int().positive().optional(),
                            targetWeightLb: z.number().positive().optional(),
                          })
                          .refine(
                            (s) => s.targetReps != null || s.targetWeightLb != null,
                            'set needs reps or weight',
                          ),
                      )
                      .min(1),
                  }),
                )
                .min(1),
            })
            .optional()
            .describe(
              'Plan a strength session: ordered exercises, each with target sets/reps/weight',
            ),
        },
      },
      async (input) => jsonResult(await planWorkout(ctx, input)),
    )

    server.registerTool(
      'complete_planned_workout',
      {
        title: 'Complete a planned workout',
        description: 'Mark a planned workout as completed (manual check-off), by id.',
        inputSchema: {
          id: z.string().describe('Planned workout id'),
        },
      },
      async ({ id }) => {
        const result = await completePlannedWorkout(ctx, { id })
        if (!result) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Planned workout ${id} not found` }],
          }
        }
        return jsonResult(result)
      },
    )

    server.registerTool(
      'cancel_planned_workout',
      {
        title: 'Cancel a planned workout',
        description: 'Delete a planned workout the user no longer intends to do, by id.',
        inputSchema: {
          id: z.string().describe('Planned workout id'),
        },
      },
      async ({ id }) => {
        const result = await cancelPlannedWorkout(ctx, { id })
        if (!result) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Planned workout ${id} not found` }],
          }
        }
        return jsonResult(result)
      },
    )

    server.registerTool(
      'skip_planned_workout',
      {
        title: 'Skip a planned workout',
        description: 'Mark a planned workout as skipped (did not do it), by id.',
        inputSchema: {
          id: z.string().describe('Planned workout id'),
        },
      },
      async ({ id }) => {
        const result = await skipPlannedWorkout(ctx, { id })
        if (!result) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Planned workout ${id} not found` }],
          }
        }
        return jsonResult(result)
      },
    )
  }

  return server
}
