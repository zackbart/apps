import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  cancelPlannedWorkout,
  completePlannedWorkout,
  getMeal,
  getProfile,
  getTodaySummary,
  listChallengeProgress,
  listConnections,
  listDailySummaries,
  listMeals,
  listPlannedWorkouts,
  listRecentBurns,
  planWorkout,
  type ToolCtx,
} from './tools.js'
import { WORKOUT_TYPES } from '../types.js'

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  }
}

export function createMcpServer(ctx: ToolCtx): McpServer {
  const server = new McpServer(
    { name: 'eater', version: '0.1.0' },
    {
      instructions:
        "Access to the user's Eater calorie and macro tracking data. Nutrition and " +
        'activity history are read-only. Use `get_today_summary` for the at-a-glance ' +
        'daily state (calories consumed, budget, macro goals, remaining). Use `list_meals` ' +
        'for history with pagination, `list_daily_summaries` for multi-day trends, and ' +
        '`list_recent_burns` for completed activity. Planned workouts are read-write: ' +
        'use `list_planned_workouts` to see scheduled intentions and `plan_workout`, ' +
        '`complete_planned_workout`, `cancel_planned_workout` to manage them. ' +
        'All calories are in kcal, all macros are in grams, all timestamps are ISO 8601 UTC, ' +
        'and workout days are YYYY-MM-DD in the user\'s local timezone.',
    },
  )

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
    'get_meal',
    {
      title: 'Get a meal by id',
      description: 'Fetch a single meal by id, including its full item breakdown.',
      inputSchema: {
        id: z.string().describe('Meal id'),
      },
    },
    async ({ id }) => {
      const meal = await getMeal(ctx, { id })
      if (!meal) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Meal ${id} not found` }],
        }
      }
      return jsonResult(meal)
    },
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
    'list_recent_burns',
    {
      title: 'List recent burns',
      description:
        'List recent activity burns (e.g. Strava, HealthKit) with calories burned and duration.',
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe('Default 20, max 100'),
      },
    },
    async (input) => jsonResult(await listRecentBurns(ctx, input)),
  )

  server.registerTool(
    'list_planned_workouts',
    {
      title: 'List planned workouts',
      description:
        'List the user\'s scheduled (self-authored) workout intentions, soonest first. ' +
        'These are distinct from completed activity in `list_recent_burns`. ' +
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

  server.registerTool(
    'plan_workout',
    {
      title: 'Plan a workout',
      description:
        'Schedule a workout intention for the user. Pick a type and a day. ' +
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
    'list_challenge_progress',
    {
      title: 'List active challenges with progress',
      description:
        'List active and upcoming challenges and the user\'s progress on each. ' +
        'Includes whether the user has joined, qualifying day count vs. target, and current completion state.',
      inputSchema: {},
    },
    async () => jsonResult(await listChallengeProgress(ctx)),
  )

  server.registerTool(
    'list_connections',
    {
      title: 'List connected providers',
      description:
        'List third-party provider connections (e.g. Strava). ' +
        'Tokens are never returned — only provider name, athlete id, and last sync time.',
      inputSchema: {},
    },
    async () => jsonResult(await listConnections(ctx)),
  )

  return server
}
