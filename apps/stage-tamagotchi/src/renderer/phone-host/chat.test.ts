import type { ChatHistoryItem } from '@proj-airi/stage-ui/types/chat'

import { describe, expect, it } from 'vitest'

import { phoneChatLines } from './chat'

describe('phone chat lines', () => {
  it('shows what the two said, and leaves out the notices, the system text, and the reply that still runs', () => {
    const messages = [
      { role: 'system', id: 'system', content: 'You are ENE.' },
      { role: 'user', id: 'question', content: 'おはよう' },
      { role: 'user', id: 'notice', content: 'The task ended.', notice: { source: 'hermes' } },
      { role: 'assistant', id: 'answer', content: 'おはよう！', slices: [], tool_results: [] },
      { role: 'assistant', id: 'draft', content: 'ところで', slices: [], tool_results: [] },
      { role: 'error', id: 'error', content: 'No answer' },
    ] as unknown as ChatHistoryItem[]

    expect(phoneChatLines(messages, 'draft')).toEqual([
      { id: 'question', role: 'user', text: 'おはよう' },
      { id: 'answer', role: 'assistant', text: 'おはよう！' },
      { id: 'error', role: 'error', text: 'No answer' },
    ])
  })

  it('sends the newest lines of a long conversation', () => {
    const messages = Array.from({ length: 100 }, (_, index) => ({ role: 'user', id: `${index}`, content: `${index}` })) as ChatHistoryItem[]
    const lines = phoneChatLines(messages)

    expect(lines).toHaveLength(60)
    expect(lines.at(-1)!.text).toBe('99')
  })
})
