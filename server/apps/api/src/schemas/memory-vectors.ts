import { foreignKey, index, integer, pgTable, primaryKey, text, timestamp, vector } from 'drizzle-orm/pg-core'

import { characterMemories } from './character-memories'

/** The dimensions of a memory vector. The embedder cuts EmbeddingGemma 2 to them. */
export const MEMORY_VECTOR_DIMENSIONS = 256

/**
 * The vector of each live memory, for the search by meaning.
 *
 * `character_memories_fields` holds the memories, and one field is one memory. `revision` is the revision of the
 * field row that the vector describes. A row with another revision is stale, and the next search embeds the memory
 * again when its text changed. `contentHash` tells whether the text changed.
 */
export const characterMemoryVectors = pgTable(
  'character_memory_vectors',
  {
    ownerId: text('owner_id').notNull(),
    /** The card id, or `~general`. */
    documentId: text('document_id').notNull(),
    /** The key of the field, `/<memory id>`. */
    key: text('key').notNull(),
    revision: integer('revision').notNull(),
    contentHash: text('content_hash').notNull(),
    model: text('model').notNull(),
    embedding: vector('embedding', { dimensions: MEMORY_VECTOR_DIMENSIONS }).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  table => [
    primaryKey({ name: 'character_memory_vectors_pk', columns: [table.ownerId, table.documentId, table.key] }),
    index('character_memory_vectors_owner_document_idx').on(table.ownerId, table.documentId),
    foreignKey({
      name: 'character_memory_vectors_document_fk',
      columns: [table.ownerId, table.documentId],
      foreignColumns: [characterMemories.ownerId, characterMemories.documentId],
    }).onDelete('cascade'),
  ],
)
