import type { ChatHistoryItem, Timeline, TopicLine, TopicSeed } from '@proj-airi/core-agent'

import type { MemoryEntry } from '../../types/memory'

import { extractMessageText } from '../chat-sync/wire-message'
import { isGameAccount, memoryIndexEntries } from '../memory-index'
import { INITIATIVE_SOURCE } from './conversation'

/**
 * Reads the autonomous lines of one conversation from `since` on, oldest first.
 *
 * Use when:
 * - The initiative runner finds the current thread, the recent topics, and the variety of the lines.
 *
 * Returns:
 * - Each line with its topic label, its time, and whether the owner wrote before the next autonomous line.
 *   Topic history needs no storage of its own, because each reply keeps its label.
 */
export function initiativeTopicLines(messages: readonly ChatHistoryItem[], since: number): TopicLine[] {
  const lines: TopicLine[] = []
  let open: { text: string, label?: string, at: number, answered: boolean } | undefined
  const close = () => {
    if (open)
      lines.push(open)
    open = undefined
  }
  for (const message of messages) {
    if (message.role === 'user' && !message.notice && open) {
      open.answered = true
      continue
    }
    if (message.role !== 'assistant' || message.proactive?.source !== INITIATIVE_SOURCE)
      continue
    close()
    const text = extractMessageText(message).trim()
    if (!text || (message.createdAt ?? 0) < since)
      continue
    open = { text, ...(message.topic ? { label: message.topic } : {}), at: message.createdAt ?? 0, answered: false }
  }
  close()
  return lines
}

/**
 * Seeds from the memory index of a card: the description line of each listed entry.
 * The index already holds what matters most now, so the seeds follow the same entries, `limit` at most.
 * The player name of the owner in a game is no topic.
 */
export function memoryTopicSeeds(entries: readonly MemoryEntry[], personaId: string, limit?: number): TopicSeed[] {
  const { own, general } = memoryIndexEntries(entries, personaId, limit)
  return [...own, ...general].filter(entry => !isGameAccount(entry)).map(entry => ({ text: entry.description || entry.body, source: 'memory' }))
}

/** A screen note is a topic after this time. A newer one is still what the owner does now. */
const SCREEN_TOPIC_MIN_AGE_MS = 20 * 60_000
/** The newest screen notes that can be topics. */
const SCREEN_TOPIC_COUNT = 8

/** Seeds from what the character noted on the owner's screen earlier, so she can come back to it. */
export function screenTopicSeeds(timeline: Timeline, now: number): TopicSeed[] {
  return timeline.notes
    .filter(note => note.source === 'model' && now - note.at >= SCREEN_TOPIC_MIN_AGE_MS)
    .slice(-SCREEN_TOPIC_COUNT)
    .map(note => ({ text: `earlier on the owner's screen: ${note.text}`, source: 'screen' }))
}
