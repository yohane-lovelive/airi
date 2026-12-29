import type { ChatHistoryItem } from '@proj-airi/core-agent'

import { currentTopicThread } from '@proj-airi/core-agent'
import { describe, expect, it } from 'vitest'

import { INITIATIVE_SOURCE } from './conversation'
import { initiativeTopicLines, memoryTopicSeeds, screenTopicSeeds } from './topics'

function owner(text: string, createdAt: number, notice = false): ChatHistoryItem {
  return { role: 'user', content: text, createdAt, id: `user-${createdAt}`, ...(notice ? { notice: { source: 'mission:reminder' } } : {}) }
}

function reply(text: string, createdAt: number, options: { source?: string, topic?: string } = {}): ChatHistoryItem {
  return {
    role: 'assistant',
    content: text,
    slices: [{ type: 'text', text }],
    tool_results: [],
    createdAt,
    id: `assistant-${createdAt}`,
    ...(options.source ? { proactive: { turnId: `turn-${createdAt}`, source: options.source } } : {}),
    ...(options.topic ? { topic: options.topic } : {}),
  }
}

describe('initiativeTopicLines', () => {
  it('reads autonomous lines with their labels, and marks a line that the owner answered', () => {
    const lines = initiativeTopicLines([
      reply('ラーメン食べたい', 10, { source: INITIATIVE_SOURCE, topic: 'ラーメン' }),
      owner('いいね', 11),
      reply('どこにする？', 12),
      reply('週末どうする？', 13, { source: INITIATIVE_SOURCE, topic: '週末の予定' }),
      owner('reminder', 14, true),
    ], 0)

    expect(lines).toEqual([
      { text: 'ラーメン食べたい', label: 'ラーメン', at: 10, answered: true },
      { text: 'どこにする？', at: 12, answered: true, reply: true },
      { text: '週末どうする？', label: '週末の予定', at: 13, answered: false },
    ])
  })

  // ROOT CAUSE:
  //
  // The owner asked about other things after her line about a headline. Only her own lines counted for the topic, so she
  // talked about the headline again.
  //
  // We fixed this by reading the topic of each reply to the owner as well.
  it('moves on to the topic of the conversation with the owner', () => {
    const lines = initiativeTopicLines([
      reply('見出しの話', 10, { source: INITIATIVE_SOURCE, topic: 'AI同士のチェス' }),
      owner('天気は？', 11),
      reply('晴れる', 12, { topic: '週末の天気' }),
    ], 0)

    expect(lines.at(-1)).toEqual({ text: '晴れる', label: '週末の天気', at: 12, answered: true, reply: true })
    expect(currentTopicThread(lines)).toMatchObject({ topic: '週末の天気', lines: 1, cold: false })
  })

  it('names an unlabeled reply by the words of the owner, and keeps only the last reply of a conversation', () => {
    const lines = initiativeTopicLines([
      reply('はじめまして', 9),
      reply('見出しの話', 10, { source: INITIATIVE_SOURCE, topic: 'AI同士のチェス' }),
      owner('天気は？', 11),
      reply('晴れる', 12),
      owner('晩ごはんは何がいいかな？', 13),
      reply('うどんがいい', 14),
      reply('机を片づけよう', 15, { source: INITIATIVE_SOURCE, topic: '片づけ' }),
      owner('うん', 16),
      reply('まず上の段から', 17),
    ], 0)

    expect(lines.map(line => [line.label, line.text, line.reply])).toEqual([
      ['AI同士のチェス', '見出しの話', undefined],
      ['晩ごはんは何がいいかな？', 'うどんがいい', true],
      ['片づけ', '机を片づけよう', undefined],
      // A short answer names no topic, so the reply itself stands for it.
      [undefined, 'まず上の段から', true],
    ])
  })

  it('skips lines before `since`, the opening line, and other proactive replies', () => {
    const lines = initiativeTopicLines([
      reply('old', 5, { source: INITIATIVE_SOURCE }),
      owner('hi', 6),
      reply('medicine time', 20, { source: 'mission:reminder' }),
      reply('new', 21, { source: INITIATIVE_SOURCE }),
    ], 10)

    expect(lines).toEqual([{ text: 'new', at: 21, answered: false }])
  })
})

describe('memoryTopicSeeds', () => {
  it('gives the index lines of the card as seeds, own entries first', () => {
    const seeds = memoryTopicSeeds([
      { id: 'a', description: 'The owner likes ramen', body: '…', updatedAt: 1 },
      { id: 'b', description: 'I like cats', body: '…', persona: 'card', updatedAt: 2 },
      { id: 'c', description: 'Another card', body: '…', persona: 'other', updatedAt: 3 },
    ], 'card')

    expect(seeds).toEqual([{ text: 'I like cats', source: 'memory' }, { text: 'The owner likes ramen', source: 'memory' }])
  })

  it('leaves out player names, and gives the text of a memory without a description', () => {
    const seeds = memoryTopicSeeds([
      { id: 'a', description: 'Game account: Chess', body: 'moonrabbit', updatedAt: 2 },
      { id: 'b', description: '', body: 'The owner has a sister', updatedAt: 1 },
    ], 'card')

    expect(seeds).toEqual([{ text: 'The owner has a sister', source: 'memory' }])
  })
})

describe('screenTopicSeeds', () => {
  const HOUR = 60 * 60_000

  it('gives what the character noted some time ago, and not what code noted or what happens now', () => {
    const seeds = screenTopicSeeds({
      notes: [
        { at: 1 * HOUR, text: 'the owner won a close match', source: 'model' },
        { at: 2 * HOUR, text: 'The owner switched to Browser', source: 'code' },
        { at: 5 * HOUR - 60_000, text: 'the owner opened a recipe', source: 'model' },
      ],
    }, 5 * HOUR)

    expect(seeds).toEqual([{ text: 'earlier on the owner\'s screen: the owner won a close match', source: 'screen' }])
    expect(screenTopicSeeds({ notes: [] }, HOUR)).toEqual([])
  })
})
