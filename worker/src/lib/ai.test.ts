import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeMeal, AnalysisError } from './ai'
import type { Env } from '../types'

function envFor(output: Record<string, unknown>): Env {
  return {
    DB: {
      prepare: () => ({ all: async () => ({ results: [] }) }),
    },
    AI: {
      run: async () => ({ output_text: JSON.stringify(output) }),
    },
    AI_PRIMARY_MODEL: 'test-primary',
    AI_ESCALATION_MODEL: 'test-escalation',
  } as unknown as Env
}

function resultWith(question: Record<string, unknown>): Record<string, unknown> {
  return {
    name: 'Test meal',
    items: [{
      name: 'Food', quantity: '100g', calories: 100,
      protein_g: 10, carbs_g: 10, fat_g: 2, fiber_g: 1,
    }],
    confidence: 'medium',
    questions: [question],
    user_provided_values: false,
  }
}

test('meal questions require the assumed answer to match an option', async () => {
  const output = resultWith({
    id: 'q1', question: 'What size?', options: ['Small', 'Large'], assumed: 'Medium', item_index: 0,
  })

  await assert.rejects(analyzeMeal(envFor(output), { description: 'food' }), AnalysisError)
})

test('meal questions must reference an analyzed item', async () => {
  const output = resultWith({
    id: 'q1', question: 'What size?', options: ['Small', 'Large'], assumed: 'Small', item_index: 2,
  })

  await assert.rejects(analyzeMeal(envFor(output), { description: 'food' }), AnalysisError)
})
