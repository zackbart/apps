import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyPromptReply,
  preparePromptOptions,
  promptView,
  resolvePollAnswer,
  type ChannelPrompt,
} from './channel-prompts'

function prompt(options = preparePromptOptions(['Small bowl', 'Large bowl'])): ChannelPrompt {
  return {
    id: 'prompt-1',
    userId: 'user-1',
    channel: 'test',
    sourceMessageId: 'message-1',
    targetMealId: 'meal-1',
    questionId: 'q1',
    question: 'How large was the bowl?',
    pollTitle: 'How large was the bowl?',
    options,
    assumed: 'Small bowl',
    pollGuid: null,
    status: 'open',
    expiresAt: '2099-01-01T00:00:00.000Z',
  }
}

test('poll options stay unique after iMessage title truncation', () => {
  const shared = 'A very long portion description that shares a prefix'
  const options = preparePromptOptions([`${shared} one`, `${shared} two`])

  assert.equal([...options[0]!.title].length <= 30, true)
  assert.equal([...options[1]!.title].length <= 30, true)
  assert.notEqual(options[0]!.title, options[1]!.title)
  assert.equal(options[1]!.value, `${shared} two`)
})

test('a number or exact option answers the active prompt', () => {
  const active = prompt()

  assert.deepEqual(classifyPromptReply('2', active), { kind: 'answer', value: 'Large bowl' })
  assert.deepEqual(classifyPromptReply('option 1', active), { kind: 'answer', value: 'Small bowl' })
  assert.deepEqual(classifyPromptReply('  LARGE   BOWL ', active), { kind: 'answer', value: 'Large bowl' })
})

test('prompt commands are exact and unrelated text remains a new meal', () => {
  const active = prompt()

  assert.deepEqual(classifyPromptReply('looks good', active), { kind: 'accept' })
  assert.deepEqual(classifyPromptReply('cancel', active), { kind: 'cancel' })
  assert.deepEqual(classifyPromptReply('undo', active), { kind: 'undo' })
  assert.deepEqual(classifyPromptReply('two eggs and toast', active), { kind: 'new-meal' })
})

test('the transport receives the exact stored poll title', () => {
  const active = { ...prompt(), question: 'Long original question', pollTitle: 'Short poll title' }

  assert.equal(promptView(active).question, 'Short poll title')
})

test('native poll choices map known labels and accept user-added choices', () => {
  const active = prompt(preparePromptOptions(['Brown rice (assumed)', 'Farro or wheat berries']))

  assert.equal(resolvePollAnswer(active, 'Farro or wheat berries'), 'Farro or wheat berries')
  assert.equal(resolvePollAnswer(active, '  Farro  '), 'Farro')
})
