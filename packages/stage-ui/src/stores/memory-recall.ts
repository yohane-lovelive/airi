import type { MemoryRecallHit, MemoryRecallMode, MemoryRecallResult } from '../libs/memory-recall'

import { chunk } from 'es-toolkit'
import { defineStore } from 'pinia'
import { array, number, object, parse, string } from 'valibot'
import { ref } from 'vue'

import { authedFetch } from '../libs/auth-fetch'
import { EMBED_STEP_TEXTS, recallMemories } from '../libs/memory-recall'
import { SERVER_URL } from '../libs/server'
import { useMemoryStore } from './memory'
import { useMemorySyncStore } from './memory-sync'

const SEARCH_PATH = '/api/v1/memory-search/search'
const EMBED_PATH = '/api/v1/memory-search/embed'

const SearchResponseSchema = object({
  records: array(object({ id: string(), score: number() })),
})

const EmbedResponseSchema = object({
  records: array(object({ embedding: array(number()) })),
})

/** The server URL can have a path, so a route joins it as the document sync does. */
function routeUrl(path: string) {
  const url = new URL(SERVER_URL)
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`
  return url
}

/** The last recall, for the inspector. It holds no memory text. */
export interface LastMemoryRecall {
  at: number
  mode: MemoryRecallMode
  count: number
  queryChars: number
}

/**
 * Recalls the memories that fit a text, by meaning on the server while the memory sync runs, and by shared characters
 * otherwise. Every reader of memories uses it: the chat reply, `builtIn_searchMemory`, and the autonomous readers.
 *
 * Use when:
 * - A request needs the entries of a card that fit a text.
 *
 * Returns:
 * - `recall`, and `lastRecall` that every window can read.
 */
export const useMemoryRecallStore = defineStore('memory-recall', () => {
  const memory = useMemoryStore()
  const memorySync = useMemorySyncStore()
  const lastRecall = ref<LastMemoryRecall>()

  async function searchOnServer(query: string, personaId: string, limit: number, signal: AbortSignal): Promise<MemoryRecallHit[]> {
    const response = await authedFetch(routeUrl(SEARCH_PATH), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query.slice(0, 500), personaId, limit }),
      signal,
    })
    // A 503 means that the server runs no embedder. The recall then uses shared characters.
    if (!response.ok)
      throw new Error(`Memory search answered ${response.status}`)
    return parse(SearchResponseSchema, await response.json()).records
  }

  /** The entries of the card and the general entries that best fit `query`, best first. */
  async function recall(query: string, personaId: string, limit = 5): Promise<MemoryRecallResult> {
    await memory.ready()
    const result = await recallMemories({
      query,
      personaId,
      limit,
      entries: memory.entries,
      ...(memorySync.active
        ? { searchByMeaning: (signal: AbortSignal) => searchOnServer(query, personaId, limit, signal), syncedAt: memorySync.lastSyncedAt }
        : {}),
    })
    lastRecall.value = { at: Date.now(), mode: result.mode, count: result.entries.length, queryChars: query.length }
    return result
  }

  /**
   * Vectors of short texts, for example topic labels, in order. The server keeps no text of them. It throws while the
   * memory sync is not active, and on every failure, so the caller compares by shared characters.
   *
   * It sends small requests one after the other, so the server can answer a search of a reply between them.
   */
  async function embedTexts(texts: readonly string[], signal: AbortSignal): Promise<number[][]> {
    if (!memorySync.active)
      throw new Error('Memory sync is not active')
    const vectors: number[][] = []
    for (const step of chunk(texts, EMBED_STEP_TEXTS)) {
      const response = await authedFetch(routeUrl(EMBED_PATH), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: step }),
        signal,
      })
      if (!response.ok)
        throw new Error(`Memory embed answered ${response.status}`)
      const { records } = parse(EmbedResponseSchema, await response.json())
      if (records.length !== step.length)
        throw new Error('Memory embed answered a wrong count')
      vectors.push(...records.map(record => record.embedding))
    }
    return vectors
  }

  return {
    lastRecall,
    recall,
    embedTexts,
  }
}, {
  synced: {
    state: true,
  },
})
