import type { ChatHistoryItem, Conversation } from '@proj-airi/core-agent'
import type { ExecutableTool } from '@xsai/text'
import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAutomaticResponseStore } from './automatic-response'
import { useDiaryStore } from './diary'
import { useDiaryWorkStore } from './diary-work'

const DAY = 24 * 60 * 60_000

const { conversation, generate } = vi.hoisted(() => ({
  conversation: { messages: [] as ChatHistoryItem[] },
  generate: vi.fn<(request: Conversation, signal?: AbortSignal, tools?: ExecutableTool[]) => Promise<string>>(),
}))

// The model is the boundary. The fake answers the diary tool.
vi.mock('../composables/text-generation', () => ({
  useTextGeneration: () => ({ generateText: () => generate }),
}))
vi.mock('./chat/session-store', () => ({
  useChatSessionStore: () => ({
    activeSessionId: 'session-1',
    sessionMetas: {
      'session-1': { sessionId: 'session-1', characterId: 'airi', updatedAt: Date.now() },
      'task-1': { sessionId: 'task-1', characterId: 'airi', updatedAt: Date.now(), recipeId: 'recipe' },
    },
    getSessionMessagesIfLoaded: (id: string) => id === 'session-1' ? conversation.messages : [{ id: 'task', role: 'user', content: 'Task text', createdAt: Date.now() - DAY }],
  }),
}))
vi.mock('./character/runtime-config', () => ({
  useCharacterRuntimeConfig: () => ({
    resolveStageCharacter: () => ({ characterId: 'airi', consciousness: { provider: 'provider', model: 'model' }, systemPrompt: 'You are AIRI.' }),
  }),
}))

function leaderRuntime(): Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'> {
  return { isLeader: () => true, onLeadershipChange: () => () => {} }
}

function textOf(request: Conversation) {
  return JSON.stringify(request.turns)
}

describe('diary work store', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    generate.mockReset()
    generate.mockImplementation(async (_request, _signal, tools) => {
      await tools![0].execute({ text: '大阪の話をした。', topic: '大阪の旅行' }, { callId: 'call-1' })
      return ''
    })
    conversation.messages = [{ id: 'user-1', role: 'user', content: '来週大阪に行くよ', createdAt: Date.now() - DAY }]
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    const diary = useDiaryStore()
    diary.enabled = false
    for (const entry of diary.entries)
      diary.remove(entry)
    disposePinia(pinia)
  })

  it('writes nothing while the setting is off or automatic responses are paused', async () => {
    const diary = useDiaryStore()
    const work = useDiaryWorkStore()
    work.initialize(leaderRuntime())
    await work.tick()
    diary.enabled = true
    useAutomaticResponseStore().enabled = false
    await work.tick()
    expect(generate).not.toHaveBeenCalled()
    useAutomaticResponseStore().enabled = true
  })

  it('writes one entry for a day, tells it to the next replies, and does not write a deleted entry again', async () => {
    const diary = useDiaryStore()
    const work = useDiaryWorkStore()
    diary.enabled = true
    work.initialize(leaderRuntime())
    await work.tick()
    await work.tick()

    expect(generate).toHaveBeenCalledTimes(1)
    const request = textOf(generate.mock.calls[0][0])
    expect(request).toContain('You are AIRI.')
    expect(request).toContain('来週大阪に行くよ')
    expect(request).not.toContain('Task text')
    expect(diary.entries).toMatchObject([{ characterId: 'airi', text: '大阪の話をした。', topic: '大阪の旅行' }])
    expect(diary.promptOf('airi')).toContain('大阪の話をした。')
    expect(diary.promptOf('other')).toBe('')

    diary.remove(diary.entries[0])
    await work.tick()
    expect(generate).toHaveBeenCalledTimes(1)
    expect(diary.entries).toEqual([])
  })

  it('shows a failure, and does not call the broken model again soon', async () => {
    generate.mockRejectedValue(new Error('No credit'))
    conversation.messages = [{ id: 'user-2', role: 'user', content: 'Hello', createdAt: Date.now() }]
    const diary = useDiaryStore()
    const work = useDiaryWorkStore()
    diary.enabled = true
    work.initialize(leaderRuntime())

    expect(await work.writeToday()).toBe(false)
    expect(work.lastError).toBe('No credit')
    await work.tick()
    expect(generate).toHaveBeenCalledTimes(1)
  })
})
