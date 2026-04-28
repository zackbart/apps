import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  getMeal,
  getProfile,
  getTodaySummary,
  listChallengeProgress,
  listConnections,
  listDailySummaries,
  listMeals,
  listRecentBurns,
  type ToolCtx,
} from './tools.js'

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
        "Read-only access to the user's Eater calorie and macro tracking data. " +
        'Use `get_today_summary` for the at-a-glance daily state (calories consumed, budget, ' +
        'macro goals, remaining). Use `list_meals` for history with pagination, ' +
        '`list_daily_summaries` for multi-day trends. All calories are in kcal, ' +
        'all macros are in grams, all timestamps are ISO 8601 UTC.',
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
