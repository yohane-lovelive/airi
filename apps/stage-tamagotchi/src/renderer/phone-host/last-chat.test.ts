import type { ChatSessionMeta } from '@proj-airi/stage-ui/types/chat-session'

import { describe, expect, it } from 'vitest'

import { lastUsedSession } from './last-chat'

function session(sessionId: string, lastAt?: number, extra: Partial<ChatSessionMeta> = {}): ChatSessionMeta {
  return { sessionId, userId: 'owner', characterId: 'card', createdAt: 0, updatedAt: 100, summary: lastAt === undefined ? {} : { lastAt }, ...extra }
}

describe('lastUsedSession', () => {
  it('gives the conversation with the newest message, and leaves out an empty one that is newer', () => {
    const sessions = [session('morning', 10), session('evening', 20), session('empty', undefined, { updatedAt: 999 })]
    expect(lastUsedSession(sessions, () => true)?.sessionId).toBe('evening')
    expect(lastUsedSession([session('empty')], () => true)).toBeUndefined()
  })

  it('leaves out what the owner does not open as a conversation', () => {
    const sessions = [
      session('talk', 1),
      session('task', 2, { hidden: true }),
      session('recipe', 3, { recipeId: 'recipe' }),
      session('outside', 4, { bindings: ['discord:1'] }),
      session('archived', 5, { archivedAt: 6 }),
      session('no-card', 7, { characterId: 'deleted' }),
    ]
    expect(lastUsedSession(sessions, ({ characterId }) => characterId === 'card')?.sessionId).toBe('talk')
  })
})
