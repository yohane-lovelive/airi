import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { prefixStorage } from 'unstorage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { storage } from '../database/storage'
import { EMBED_STEP_TEXTS } from '../libs/memory-recall'
import { useAuthStore } from './auth'
import { useMemoryStore } from './memory'
import { useMemoryRecallStore } from './memory-recall'

const { authedFetch } = vi.hoisted(() => ({
  authedFetch: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}))

// The server is the boundary. The fake answers the search route.
vi.mock('../libs/auth-fetch', () => ({ authedFetch }))

const records = prefixStorage(storage, 'memory')

/** Other stores, for example the feature flags, also call the server. Only the search calls count here. */
function searchCalls() {
  return authedFetch.mock.calls.filter(([url]) => String(url).endsWith('/api/v1/memory-search/search'))
}

/** Answers the search route with `answer`, and every other route with 404. */
function answerSearch(answer: () => Response) {
  authedFetch.mockImplementation(async url => String(url).endsWith('/api/v1/memory-search/search') ? answer() : new Response(null, { status: 404 }))
}

// The sync of the memories has its own tests. Here it only turns the feature on.
const sync = reactive({ active: false, lastSyncedAt: undefined as number | undefined })
vi.mock('./memory-sync', () => ({ useMemorySyncStore: () => sync }))

describe('memory recall store', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(async () => {
    sync.active = false
    await records.clear()
    authedFetch.mockReset()
    answerSearch(() => new Response(null, { status: 404 }))
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(async () => {
    disposePinia(pinia)
    await records.clear()
  })

  async function remember() {
    const memory = useMemoryStore()
    const ramen = (await memory.write({ description: '', body: '好物はラーメン' }, 'airi'))!
    const cat = (await memory.write({ description: '', body: '猫を飼っている' }, 'airi'))!
    return { ramen, cat }
  }

  it('recalls by shared characters while the memory sync is off, and asks no server', async () => {
    const { ramen } = await remember()

    const result = await useMemoryRecallStore().recall('ラーメンの話', 'airi')

    expect(result).toEqual({ mode: 'characters', entries: [ramen] })
    expect(searchCalls()).toEqual([])
    expect(useMemoryRecallStore().lastRecall).toMatchObject({ mode: 'characters', count: 1, queryChars: 6 })
  })

  it('asks the server while the memory sync runs, and falls back on a 503', async () => {
    useAuthStore().user = { id: 'user-1', name: 'user-1', email: 'user-1@example.test', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }
    sync.active = true
    const { cat } = await remember()
    answerSearch(() => Response.json({ records: [{ id: cat.id, score: 0.8 }] }))

    const byMeaning = await useMemoryRecallStore().recall('ペットはいる？', 'airi')

    expect(byMeaning).toEqual({ mode: 'meaning', entries: [cat] })
    const [[, init]] = searchCalls()
    expect(JSON.parse(String(init?.body))).toEqual({ query: 'ペットはいる？', personaId: 'airi', limit: 5 })

    answerSearch(() => Response.json({ error: 'EMBEDDER_UNAVAILABLE' }, { status: 503 }))
    expect((await useMemoryRecallStore().recall('猫', 'airi')).mode).toBe('characters')
  })

  it('embeds texts on the server only while the memory sync runs', async () => {
    const signal = new AbortController().signal
    await expect(useMemoryRecallStore().embedTexts(['ラーメン'], signal)).rejects.toThrow()

    useAuthStore().user = { id: 'user-1', name: 'user-1', email: 'user-1@example.test', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }
    sync.active = true
    authedFetch.mockImplementation(async url => String(url).endsWith('/api/v1/memory-search/embed') ? Response.json({ records: [{ embedding: [1, 0] }] }) : new Response(null, { status: 404 }))

    expect(await useMemoryRecallStore().embedTexts(['ラーメン'], signal)).toEqual([[1, 0]])
  })

  // ROOT CAUSE:
  //
  // A merge of memories compares up to 50 texts, but the server takes 32 in one request. So the server refused it.
  //
  // We fixed this with several small requests.
  it('embeds many texts with several small requests, in order', async () => {
    useAuthStore().user = { id: 'user-1', name: 'user-1', email: 'user-1@example.test', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }
    sync.active = true
    const sizes: number[] = []
    authedFetch.mockImplementation(async (_url, init) => {
      const { texts } = JSON.parse(String(init?.body)) as { texts: string[] }
      sizes.push(texts.length)
      return Response.json({ records: texts.map(text => ({ embedding: [Number(text)] })) })
    })
    const texts = Array.from({ length: EMBED_STEP_TEXTS + 2 }, (_, index) => String(index))

    const vectors = await useMemoryRecallStore().embedTexts(texts, new AbortController().signal)

    expect(vectors).toEqual(texts.map(text => [Number(text)]))
    expect(sizes).toEqual([EMBED_STEP_TEXTS, 2])
  })
})
