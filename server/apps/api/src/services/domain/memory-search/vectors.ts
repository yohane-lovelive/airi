import type { Database } from '../../../libs/db'
import type { EmbedderClient } from '../../adapters/embedder'

import { createHash } from 'node:crypto'

import { and, cosineDistance, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { is, looseObject, string } from 'valibot'

import { characterMemories, characterMemoryFields } from '../../../schemas/character-memories'
import { characterMemoryVectors } from '../../../schemas/memory-vectors'
/** A refresh stores its vectors after this many memories, so a slow embedder answers before its time limit. */
export const REFRESH_BATCH = 8

/** The parts of a stored memory that the embedder reads. The memory service checked the whole value at the write. */
const memoryTextSchema = looseObject({ description: string(), body: string() })

/** One live memory as it is stored now. */
interface CurrentMemory {
  documentId: string
  key: string
  revision: number
  text: string
}

function contentHash(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

/** The live memories of some documents: the newest row of each key, without removed memories and deleted documents. */
async function currentMemories(db: Database, ownerId: string, documentIds: readonly string[]): Promise<CurrentMemory[]> {
  const rows = await db.selectDistinctOn([characterMemoryFields.documentId, characterMemoryFields.key], {
    documentId: characterMemoryFields.documentId,
    key: characterMemoryFields.key,
    revision: characterMemoryFields.revision,
    value: characterMemoryFields.value,
  })
    .from(characterMemoryFields)
    .innerJoin(characterMemories, and(eq(characterMemories.ownerId, characterMemoryFields.ownerId), eq(characterMemories.documentId, characterMemoryFields.documentId)))
    .where(and(
      eq(characterMemoryFields.ownerId, ownerId),
      inArray(characterMemoryFields.documentId, [...documentIds]),
      isNull(characterMemories.deletedAt),
    ))
    .orderBy(characterMemoryFields.documentId, characterMemoryFields.key, desc(characterMemoryFields.revision))

  return rows.flatMap(({ documentId, key, revision, value }) => {
    // A removed memory has a `null` value.
    if (!is(memoryTextSchema, value))
      return []
    return [{ documentId, key, revision, text: value.description ? `${value.description}\n${value.body}` : value.body }]
  })
}

/**
 * Brings the vectors of some documents to their stored memories.
 *
 * - A memory whose text and model did not change keeps its vector. Only its revision changes.
 * - A new or changed memory is embedded. One call embeds at most `limit` of them, and stores each batch at once.
 * - After the caller left, no other batch starts. The next search goes on with the rest.
 * - A vector whose memory is gone goes too, so the search never finds a removed memory.
 */
export async function refreshVectors(db: Database, embedder: EmbedderClient, ownerId: string, documentIds: readonly string[], { limit, signal }: { limit: number, signal?: AbortSignal }) {
  const inDocuments = and(eq(characterMemoryVectors.ownerId, ownerId), inArray(characterMemoryVectors.documentId, [...documentIds]))
  const memories = await currentMemories(db, ownerId, documentIds)
  const keyOf = (row: { documentId: string, key: string }) => JSON.stringify([row.documentId, row.key])
  const stored = new Map((await db.select().from(characterMemoryVectors).where(inDocuments)).map(row => [keyOf(row), row]))
  const live = new Set(memories.map(keyOf))

  const gone = [...stored.values()].filter(row => !live.has(keyOf(row)))
  for (const [documentId, rows] of Map.groupBy(gone, row => row.documentId)) {
    await db.delete(characterMemoryVectors).where(and(
      eq(characterMemoryVectors.ownerId, ownerId),
      eq(characterMemoryVectors.documentId, documentId),
      inArray(characterMemoryVectors.key, rows.map(row => row.key)),
    ))
  }

  const rows: (typeof characterMemoryVectors.$inferInsert)[] = []
  const toEmbed: (CurrentMemory & { hash: string })[] = []
  for (const memory of memories) {
    const previous = stored.get(keyOf(memory))
    const sameModel = previous?.model === embedder.model
    if (sameModel && previous?.revision === memory.revision)
      continue
    const hash = contentHash(memory.text)
    if (previous && sameModel && previous.contentHash === hash)
      rows.push({ ...previous, revision: memory.revision, updatedAt: new Date() })
    else
      toEmbed.push({ ...memory, hash })
  }

  await storeVectors(db, rows)

  const chosen = toEmbed.slice(0, limit)
  for (let start = 0; start < chosen.length && !signal?.aborted; start += REFRESH_BATCH) {
    const batch = chosen.slice(start, start + REFRESH_BATCH)
    // The batch that runs ignores the signal, because its vectors help the next search.
    const embeddings = await embedder.embed(batch.map(item => item.text), 'document')
    await storeVectors(db, batch.map((item, index) => ({
      ownerId,
      documentId: item.documentId,
      key: item.key,
      revision: item.revision,
      contentHash: item.hash,
      model: embedder.model,
      embedding: embeddings[index],
      updatedAt: new Date(),
    })))
  }
}

async function storeVectors(db: Database, rows: (typeof characterMemoryVectors.$inferInsert)[]) {
  if (!rows.length)
    return
  await db.insert(characterMemoryVectors).values(rows).onConflictDoUpdate({
    target: [characterMemoryVectors.ownerId, characterMemoryVectors.documentId, characterMemoryVectors.key],
    set: {
      revision: sql`excluded.revision`,
      contentHash: sql`excluded.content_hash`,
      model: sql`excluded.model`,
      embedding: sql`excluded.embedding`,
      updatedAt: sql`excluded.updated_at`,
    },
  })
}

/** The memories of some documents, nearest to the query vector first. Call {@link refreshVectors} before it. */
export async function nearestMemories(db: Database, ownerId: string, query: number[], model: string, documentIds: readonly string[], limit: number) {
  const distance = cosineDistance(characterMemoryVectors.embedding, query)
  const rows = await db.select({ key: characterMemoryVectors.key, distance })
    .from(characterMemoryVectors)
    .where(and(
      eq(characterMemoryVectors.ownerId, ownerId),
      eq(characterMemoryVectors.model, model),
      inArray(characterMemoryVectors.documentId, [...documentIds]),
    ))
    .orderBy(distance)
    .limit(limit)
  // The key is `/<memory id>`.
  return rows.map(row => ({ id: row.key.slice(1), score: 1 - Number(row.distance) }))
}
