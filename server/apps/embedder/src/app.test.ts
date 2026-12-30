import type { AddressInfo } from 'node:net'

import type { TextEmbedder } from './model'

import { createServer } from 'node:http'

import { useLogger } from '@guiiai/logg'
import { getRequestListener } from '@hono/node-server'
import { describe, expect, it, vi } from 'vitest'

import { createEmbedderApp, MAX_BATCH_TEXTS } from './app'

function fakeEmbedder(): TextEmbedder {
  return { embed: vi.fn<TextEmbedder['embed']>(async texts => texts.map((_, index) => [index, 1])) }
}

function post(app: ReturnType<typeof createEmbedderApp>, body: unknown) {
  return app.request('/embed', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
}

describe('createEmbedderApp', () => {
  it('returns one embedding for each text, in order, for the task', async () => {
    const embedder = fakeEmbedder()
    const app = createEmbedderApp(embedder, useLogger('test'))

    const response = await post(app, { texts: ['a', 'b'], task: 'query' })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ records: [{ embedding: [0, 1] }, { embedding: [1, 1] }] })
    expect(embedder.embed).toHaveBeenCalledWith(['a', 'b'], 'query', expect.any(AbortSignal))
  })

  it('refuses an unknown task, an empty text, and a batch over the limit', async () => {
    const embedder = fakeEmbedder()
    const app = createEmbedderApp(embedder, useLogger('test'))

    expect((await post(app, { texts: ['a'], task: 'image' })).status).toBe(400)
    expect((await post(app, { texts: [''], task: 'query' })).status).toBe(400)
    expect((await post(app, { texts: Array.from<string>({ length: MAX_BATCH_TEXTS + 1 }).fill('a'), task: 'query' })).status).toBe(400)
    expect((await post(app, 'not json')).status).toBe(400)
    expect(embedder.embed).not.toHaveBeenCalled()
  })

  // ROOT CAUSE:
  //
  // The server went on with the work of a caller that gave up, so the work of several callers piled up.
  //
  // We fixed this by handing the abort signal of the request to the embedder.
  it('tells the embedder that the caller left', async () => {
    const signals: AbortSignal[] = []
    const app = createEmbedderApp({ embed: (_texts, _task, signal) => new Promise((_resolve, reject) => {
      signals.push(signal!)
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
    }) }, useLogger('test'))
    const server = createServer(getRequestListener(app.fetch))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const caller = new AbortController()
      const request = fetch(`http://127.0.0.1:${port}/embed`, { method: 'POST', body: JSON.stringify({ texts: ['a'], task: 'query' }), signal: caller.signal })
      const rejected = expect(request).rejects.toThrow()
      await expect.poll(() => signals.length).toBe(1)

      caller.abort()

      await rejected
      await expect.poll(() => signals[0].aborted).toBe(true)
    }
    finally {
      server.close()
    }
  })

  it('answers the health check', async () => {
    const response = await createEmbedderApp(fakeEmbedder(), useLogger('test')).request('/healthz')

    expect(await response.json()).toEqual({ ok: true })
  })
})
