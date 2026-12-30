import type { Database } from '../../../libs/db'
import type { EmbedderClient } from '../../adapters/embedder'

import { eq } from 'drizzle-orm'

import { characterMemoryVectors } from '../../../schemas/memory-vectors'
import { createEmbedderUnavailableError } from '../../adapters/embedder'
import { GENERAL_MEMORY_DOCUMENT_ID } from '../character-memories'
import { nearestMemories, refreshVectors } from './vectors'

/** A search embeds at most this many new or changed memories first, so one search stays short. */
const STALE_VECTORS_PER_SEARCH = 64

export interface MemorySearch {
  query: string
  /** The character card. The search also reads the general memories. */
  personaId: string
  limit: number
}

/**
 * Finds the synchronized memories of a user by meaning. `createCharacterMemoryService` stores them.
 *
 * Use when:
 * - A device recalls memories for a text, or compares short texts with each other.
 *
 * Expects:
 * - `embedder` is absent when the deployment runs no embedder. The calls then throw `503 EMBEDDER_UNAVAILABLE`.
 *
 * Returns:
 * - `search`, which first embeds the memories that changed after the last search of their card, and `embed`.
 */
export function createMemorySearchService(db: Database, embedder?: EmbedderClient) {
  function requireEmbedder() {
    if (!embedder)
      throw createEmbedderUnavailableError()
    return embedder
  }

  return {
    /** The memories of the card and the general memories that are nearest to the query, best first. */
    async search(ownerId: string, search: MemorySearch, signal?: AbortSignal) {
      const client = requireEmbedder()
      const documentIds = [search.personaId, GENERAL_MEMORY_DOCUMENT_ID]
      await refreshVectors(db, client, ownerId, documentIds, { limit: STALE_VECTORS_PER_SEARCH, signal })
      const [query] = await client.embed([search.query], 'query', signal)
      return { records: await nearestMemories(db, ownerId, query, client.model, documentIds, search.limit) }
    },

    /**
     * Vectors of short texts that the client compares with each other, for example topic labels. The query prefix
     * separated same and other topics best for short Japanese labels, better than the prefix for sentence similarity.
     */
    async embed(texts: readonly string[], signal?: AbortSignal) {
      const embeddings = await requireEmbedder().embed(texts, 'query', signal)
      return { records: embeddings.map(embedding => ({ embedding })) }
    },

    async deleteAllForUser(ownerId: string) {
      await db.delete(characterMemoryVectors).where(eq(characterMemoryVectors.ownerId, ownerId))
    },
  }
}

export type MemorySearchService = ReturnType<typeof createMemorySearchService>
