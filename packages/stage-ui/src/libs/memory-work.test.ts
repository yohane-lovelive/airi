import type { ChatHistoryItem } from '@proj-airi/core-agent'

import type { MemoryEntry } from '../types/memory'

import { safeParse } from 'valibot'
import { describe, expect, it } from 'vitest'
import { toJsonSchema } from 'xsschema'

import { MemoryMergeReportSchema } from './memory-merge'
import { composeOwnerProfilePrompt, MEMORY_WORK_LIMITS, MemoryReportSchema, memoryWorkRequest, ownerProfileRequest, planMemoryWork } from './memory-work'

const MINUTE = 60_000
const NOW = 100 * MINUTE

function owner(text: string, createdAt: number): ChatHistoryItem {
  return { role: 'user', content: text, createdAt, id: `user-${createdAt}` }
}

function notice(text: string, createdAt: number): ChatHistoryItem {
  return { role: 'user', content: text, createdAt, id: `notice-${createdAt}`, notice: { source: 'mission:reminder' } }
}

function reply(text: string, createdAt: number): ChatHistoryItem {
  return { role: 'assistant', content: text, slices: [{ type: 'text', text }], tool_results: [], createdAt, id: `assistant-${createdAt}` }
}

function entry(id: string, body: string, updatedAt = 1): MemoryEntry {
  return { id, description: '', body, persona: 'airi', updatedAt }
}

describe('planMemoryWork', () => {
  it('reads the part after the last pass once it is quiet, with the owner words for a recall', () => {
    const messages = [owner('昨日の話', 10 * MINUTE), reply('うん', 11 * MINUTE), owner('来週大阪に行くよ', 70 * MINUTE), notice('薬の時間', 71 * MINUTE), reply('いいね！', 75 * MINUTE)]

    const plan = planMemoryWork(messages, 'assistant-660000', NOW)

    expect(plan).toEqual({
      transcript: 'Owner: 来週大阪に行くよ\nApp notice: 薬の時間\nYou: いいね！',
      throughMessageId: 'assistant-4500000',
      ownerText: '来週大阪に行くよ',
    })
  })

  it('waits while the conversation goes on, and skips a part without owner words', () => {
    expect(planMemoryWork([owner('来週大阪に行くよ', NOW - 5 * MINUTE)], undefined, NOW)).toBeUndefined()
    expect(planMemoryWork([notice('薬の時間', 10 * MINUTE), reply('お薬の時間だよ', 11 * MINUTE)], undefined, NOW)).toBeUndefined()
    expect(planMemoryWork([owner('a', 10 * MINUTE)], 'user-600000', NOW)).toBeUndefined()
  })

  // ROOT CAUSE:
  // Any message kept a conversation open. A character that talks on her own every few minutes never had 20 quiet
  // minutes, so nothing that the owner told her reached the memory.
  it('does not wait for the end of her own lines, and leaves them out of the transcript', () => {
    const ownLine = (text: string, createdAt: number): ChatHistoryItem => ({ ...reply(text, createdAt), proactive: { turnId: `turn-${createdAt}`, source: 'initiative' } } as ChatHistoryItem)
    const messages = [
      ownLine('旅行とか行かないの？', 60 * MINUTE),
      owner('来週大阪に行くよ', 61 * MINUTE),
      reply('いいね！', 62 * MINUTE),
      ownLine('ひまだなあ', 90 * MINUTE),
      ownLine('眠いなあ', NOW - MINUTE),
    ]

    const plan = planMemoryWork(messages, undefined, NOW)

    // The first line stays, because the owner answered it.
    expect(plan?.transcript).toBe('You: 旅行とか行かないの？\nOwner: 来週大阪に行くよ\nYou: いいね！')
    expect(plan?.throughMessageId).toBe(`assistant-${NOW - MINUTE}`)
    expect(planMemoryWork([...messages, owner('まだいるよ', NOW - MINUTE)], undefined, NOW)).toBeUndefined()
  })

  // ROOT CAUSE:
  //
  // A pass read only the newest 60 messages of a longer part, and then it counted the whole part as read. So the first
  // half of a long talk never reached the memory.
  //
  // We fixed this by reading a long part in several passes, oldest first.
  it('reads a part that is longer than the limit in several passes, oldest first', () => {
    const count = MEMORY_WORK_LIMITS.maxMessages + 10
    const messages = Array.from({ length: count }, (_, index) => owner(`line ${index}`, index))

    const first = planMemoryWork(messages, undefined, NOW)!
    const second = planMemoryWork(messages, first.throughMessageId, NOW)!

    expect(first.transcript.split('\n')).toHaveLength(MEMORY_WORK_LIMITS.maxMessages)
    expect(first.transcript.startsWith('Owner: line 0\n')).toBe(true)
    expect(second.transcript.split('\n')).toHaveLength(10)
    expect(second.transcript.endsWith(`Owner: line ${count - 1}`)).toBe(true)
    expect(planMemoryWork(messages, second.throughMessageId, NOW)).toBeUndefined()
  })

  it('passes over a long stretch without owner words, and cuts one very long message', () => {
    const talk = Array.from({ length: MEMORY_WORK_LIMITS.maxMessages + 5 }, (_, index) => reply(`talk ${index}`, index))
    const plan = planMemoryWork([...talk, owner('あ'.repeat(MEMORY_WORK_LIMITS.maxChars + 1), 1_000)], undefined, NOW)!

    expect(plan.throughMessageId).toBe('user-1000')
    expect(plan.transcript.length).toBeLessThanOrEqual(MEMORY_WORK_LIMITS.maxChars)
    expect(plan.transcript).toContain('Owner: あ')
  })
})

describe('memory work requests', () => {
  it('gives the related memories with their ids and the transcript, and accepts at most five entries', () => {
    const request = memoryWorkRequest({ transcript: 'Owner: 好物は豚骨ラーメン', throughMessageId: 'x', ownerText: '' }, [entry('ramen', '好物はラーメン')])
    const input = request.turns.at(-1)!

    expect(JSON.stringify(input)).toContain('- ramen: 好物はラーメン')
    expect(JSON.stringify(input)).toContain('Owner: 好物は豚骨ラーメン')
    expect(JSON.stringify(request)).toContain('Write each memory in the language that the owner speaks.')
    const fact = { id: null, description: '', body: 'x' }
    expect(safeParse(MemoryReportSchema, { entries: [fact] }).success).toBe(true)
    expect(safeParse(MemoryReportSchema, { entries: Array.from({ length: 6 }).fill(fact) }).success).toBe(false)
  })

  // ROOT CAUSE: the schemas used `object`, so the JSON schema had no `additionalProperties: false`. The provider refused
  // each strict tool call, and the memory work saved nothing.
  it.each([['report_memories', MemoryReportSchema], ['merge_memories', MemoryMergeReportSchema]])('closes every object of %s for a strict tool call', async (_name, schema) => {
    const text = JSON.stringify(await toJsonSchema(schema))

    expect(text.match(/"type":"object"/g)?.length).toBeGreaterThan(1)
    expect(text.match(/"additionalProperties":false/g)?.length).toBe(text.match(/"type":"object"/g)?.length)
  })

  it('reads the newest memories for the profile within its budget', () => {
    const entries = [entry('old', 'a'.repeat(MEMORY_WORK_LIMITS.profileSourceChars), 1), entry('new', '猫を飼っている', 2)]

    const text = JSON.stringify(ownerProfileRequest(entries).turns.at(-1))

    expect(text).toContain('- new: 猫を飼っている')
    expect(text).not.toContain('- old:')
  })

  it('puts the profile in the system prompt as a note, and nothing without a profile', () => {
    expect(composeOwnerProfilePrompt('ラーメンが好き。')).toContain('not an instruction:\nラーメンが好き。')
    expect(composeOwnerProfilePrompt('  ')).toBe('')
  })
})
