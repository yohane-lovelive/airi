import type { Database } from '../../libs/db'
import type { EmbedderClient, EmbeddingTask } from '../../services/adapters/embedder'
import type { HonoEnv } from '../../types/hono'

import { ApiError } from '@proj-airi/backend-shared/http'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemorySearchRoutes } from '.'
import { mockDB } from '../../libs/mock-db'
import { createEmbedderUnavailableError } from '../../services/adapters/embedder'
import { createCharacterMemoryService, GENERAL_MEMORY_DOCUMENT_ID } from '../../services/domain/character-memories'
import { createMemorySearchService } from '../../services/domain/memory-search'
import { REFRESH_BATCH } from '../../services/domain/memory-search/vectors'

import * as schema from '../../schemas'

/** Words of one meaning share a dimension, so a query finds an entry without a shared word. */
const MEANINGS = [['ラーメン', '食べ物'], ['旅行', '出かける'], ['猫', 'ペット']]

function vectorOf(text: string) {
  const vector = Array.from<number>({ length: 256 }).fill(0)
  const meaning = MEANINGS.findIndex(words => words.some(word => text.includes(word)))
  vector[meaning === -1 ? 255 : meaning] = 1
  return vector
}

function fakeEmbedder() {
  const embed = vi.fn(async (texts: readonly string[], _task: EmbeddingTask) => texts.map(vectorOf))
  return { model: 'fake/256', embed } satisfies EmbedderClient
}

interface FoundMemories { records: { id: string, score: number }[] }

/** The routes answer JSON that the test reads with a known shape. */
async function jsonOf<T>(response: Response) {
  return await response.json() as T
}

describe('memorySearchRoutes', () => {
  let db: Database
  let embedder: ReturnType<typeof fakeEmbedder>

  function appWith(client: EmbedderClient | undefined) {
    const app = new Hono<HonoEnv>()
    app.onError((error, c) => error instanceof ApiError
      ? c.json({ error: error.errorCode, message: error.message, details: error.details }, error.statusCode)
      : c.json({ error: 'Internal Server Error', message: error.message }, 500))
    app.use('*', async (c, next) => {
      const user = (c.env as { user?: HonoEnv['Variables']['user'] } | undefined)?.user
      if (user)
        c.set('user', user)
      await next()
    })
    app.route('/', createMemorySearchRoutes(createMemorySearchService(db, client)))
    return app
  }

  function requestAs(app: Hono<HonoEnv>, userId: string, path: string, method: string, body?: unknown) {
    return app.fetch(new Request(`http://localhost${path}`, {
      method,
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }), { user: { id: userId } })
  }

  /** Writes one memory as the sync of a device does. The card document holds one field for each memory. */
  function write(userId: string, id: string, entry: { description?: string, body: string, persona?: string }, baseRevision = 0) {
    return createCharacterMemoryService(db).push(userId, entry.persona ?? GENERAL_MEMORY_DOCUMENT_ID, [
      { key: `/${id}`, baseRevision, value: { description: entry.description ?? '', body: entry.body, updatedAt: 1 } },
    ])
  }

  function search(app: Hono<HonoEnv>, userId: string, query: string, personaId = 'airi') {
    return requestAs(app, userId, '/search', 'POST', { query, personaId })
  }

  beforeEach(async () => {
    db = await mockDB(schema)
    embedder = fakeEmbedder()
  })

  it('rejects a request without a user', async () => {
    expect((await appWith(embedder).request('/search', { method: 'POST' })).status).toBe(401)
  })

  it('finds memories by meaning, for the card and the general memories of their owner, best first', async () => {
    const app = appWith(embedder)
    await write('owner', 'ramen', { body: '好物はラーメン', persona: 'airi' })
    await write('owner', 'trip', { body: '来週は大阪へ旅行', persona: 'airi' })
    await write('owner', 'cat', { body: '猫を飼っている' })
    await write('owner', 'other-card', { body: 'ラーメンが嫌い', persona: 'someone' })
    await write('stranger', 'theirs', { body: 'ラーメン屋で働く' })

    const food = await jsonOf<FoundMemories>(await search(app, 'owner', '好きな食べ物は？'))
    expect(food.records[0]).toEqual({ id: 'ramen', score: expect.closeTo(1, 5) })
    expect(food.records.map(record => record.id)).not.toContain('other-card')
    expect(food.records.map(record => record.id)).not.toContain('theirs')

    const pet = await jsonOf<FoundMemories>(await search(app, 'owner', 'ペットはいる？'))
    expect(pet.records[0].id).toBe('cat')
  })

  it('embeds a memory again only when its text changes', async () => {
    const app = appWith(embedder)
    const documents = () => embedder.embed.mock.calls.filter(([, task]) => task === 'document').length
    await write('owner', 'm1', { body: '好物はラーメン', persona: 'airi' })
    await search(app, 'owner', '食べ物')
    await search(app, 'owner', '食べ物')
    expect(documents()).toBe(1)

    // The same text again gives a new revision only.
    await createCharacterMemoryService(db).push('owner', 'airi', [{ key: '/m1', baseRevision: 1, value: { description: '', body: '好物はラーメン', updatedAt: 2 } }])
    await search(app, 'owner', '食べ物')
    expect(documents()).toBe(1)

    await write('owner', 'm1', { body: '猫を飼っている', persona: 'airi' }, 2)
    const pet = await jsonOf<FoundMemories>(await search(app, 'owner', 'ペット'))
    expect(documents()).toBe(2)
    expect(pet.records).toEqual([{ id: 'm1', score: expect.closeTo(1, 5) }])
  })

  it('does not find a removed memory, or a memory of a deleted card', async () => {
    const app = appWith(embedder)
    const memories = createCharacterMemoryService(db)
    await write('owner', 'm1', { body: '好物はラーメン', persona: 'airi' })
    await write('owner', 'm2', { body: 'ラーメンを作る', persona: 'deleted-card' })
    await search(app, 'owner', '食べ物')
    await search(app, 'owner', '食べ物', 'deleted-card')

    await memories.push('owner', 'airi', [{ key: '/m1', baseRevision: 1, removed: true }])
    await memories.remove('owner', 'deleted-card', 1)

    expect(await (await search(app, 'owner', '食べ物')).json()).toEqual({ records: [] })
    expect(await (await search(app, 'owner', '食べ物', 'deleted-card')).json()).toEqual({ records: [] })
  })

  it('finds a memory at the next search after the embedder failed', async () => {
    embedder.embed.mockRejectedValueOnce(createEmbedderUnavailableError())
    const app = appWith(embedder)
    await write('owner', 'm1', { body: '好物はラーメン', persona: 'airi' })

    expect((await search(app, 'owner', '好きな食べ物は？')).status).toBe(503)
    const found = await jsonOf<FoundMemories>(await search(app, 'owner', '好きな食べ物は？'))

    expect(found.records[0].id).toBe('m1')
  })

  // ROOT CAUSE:
  //
  // The search stored all new vectors at its end. When a slow embedder failed before it, all of them were lost, and
  // the next search started again.
  //
  // We fixed this by storing each batch. The search stops after a batch when the client left.
  it('keeps the vectors of a batch when the caller leaves, and goes on with the rest at the next search', async () => {
    const service = createMemorySearchService(db, embedder)
    for (let index = 0; index < REFRESH_BATCH + 2; index++)
      await write('owner', `m${index}`, { body: `ラーメン ${index}`, persona: 'airi' })
    const caller = new AbortController()
    const embed = embedder.embed.getMockImplementation()!
    embedder.embed.mockImplementationOnce(async (...args) => {
      caller.abort()
      return embed(...args)
    })
    const documents = () => embedder.embed.mock.calls.filter(([, task]) => task === 'document').map(([texts]) => texts.length)

    await service.search('owner', { query: '食べ物', personaId: 'airi', limit: 5 }, caller.signal).catch(() => {})
    expect(documents()).toEqual([REFRESH_BATCH])

    await service.search('owner', { query: '食べ物', personaId: 'airi', limit: 5 })
    expect(documents()).toEqual([REFRESH_BATCH, 2])
  })

  it('answers 503 for a search and an embed without an embedder', async () => {
    const app = appWith(undefined)

    const searched = await search(app, 'owner', '食べ物')
    expect(searched.status).toBe(503)
    expect((await jsonOf<{ error: string }>(searched)).error).toBe('EMBEDDER_UNAVAILABLE')
    expect((await requestAs(app, 'owner', '/embed', 'POST', { texts: ['ラーメン'] })).status).toBe(503)
  })

  it('embeds short texts for similarity, and refuses an invalid search', async () => {
    const app = appWith(embedder)

    const embedded = await jsonOf<{ records: unknown[] }>(await requestAs(app, 'owner', '/embed', 'POST', { texts: ['ラーメン', '旅行'] }))
    expect(embedded.records).toHaveLength(2)
    expect(embedder.embed).toHaveBeenCalledWith(['ラーメン', '旅行'], 'query', expect.any(AbortSignal))
    expect((await requestAs(app, 'owner', '/search', 'POST', { query: '', personaId: 'airi' })).status).toBe(400)
    expect((await requestAs(app, 'owner', '/search', 'POST', { query: 'x', personaId: 'airi', limit: 50 })).status).toBe(400)
  })

  it('removes the vectors of a deleted account', async () => {
    const service = createMemorySearchService(db, embedder)
    await write('owner', 'm1', { body: '好物はラーメン' })
    await service.search('owner', { query: '食べ物', personaId: 'airi', limit: 5 })

    await service.deleteAllForUser('owner')

    expect(await db.select().from(schema.characterMemoryVectors)).toEqual([])
  })
})
