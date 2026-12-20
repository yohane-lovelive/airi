import type { GenerationProvider, GenerationRequest } from '../../../types'

import { describe, expect, it, vi } from 'vitest'

import { providerOpenAICompatible } from './index'

async function createProvider(reasoningControl: 'none' | 'thinking' | 'reasoning-effort', api: 'chat-completions' | 'responses' = 'chat-completions') {
  return await providerOpenAICompatible.createProvider({
    apiKey: 'sk-test',
    baseUrl: 'https://example.test/v1/',
    api,
    reasoningControl,
  }) as GenerationProvider
}

/** The body that a generation request sends, with the reasoning option that the chat runtime passes on. */
async function bodyOf(request: GenerationRequest) {
  const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
  const stream = await request.model({ input: [{ role: 'user', content: 'hello' }], reasoningEffort: request.config.reasoningEffort })
  // The request starts with the first read.
  await stream.getReader().read().catch(() => {})
  const [input, init] = network.mock.lastCall!
  network.mockRestore()
  return await new Response(input instanceof Request ? input.body : init?.body).json() as Record<string, unknown>
}

describe('providerOpenAICompatible reasoning control', () => {
  it('sends no reasoning field by default, so an unknown server keeps working', async () => {
    const provider = await createProvider('none')

    const body = await bodyOf(provider.generation('model', { reasoning: 'disabled' }))

    expect(body).not.toHaveProperty('thinking')
    expect(body).not.toHaveProperty('reasoning_effort')
  })

  it('switches thinking on and off for a DeepSeek-style server, at any effort', async () => {
    const provider = await createProvider('thinking')

    expect(await bodyOf(provider.generation('model', { reasoning: 'disabled' }))).toMatchObject({ thinking: { type: 'disabled' } })
    expect(await bodyOf(provider.generation('model', { reasoning: 'enabled', effort: 'low' }))).toMatchObject({ thinking: { type: 'enabled' } })
    expect(await bodyOf(provider.generation('model'))).not.toHaveProperty('thinking')
  })

  it('sends the effort for an OpenAI-style server, and none for disabled', async () => {
    const provider = await createProvider('reasoning-effort')

    expect(await bodyOf(provider.generation('model', { reasoning: 'enabled', effort: 'low' }))).toMatchObject({ reasoning_effort: 'low' })
    expect(await bodyOf(provider.generation('model', { reasoning: 'enabled' }))).toMatchObject({ reasoning_effort: 'medium' })
    expect(await bodyOf(provider.generation('model', { reasoning: 'disabled' }))).toMatchObject({ reasoning_effort: 'none' })
  })

  it('uses the effort form of the Responses API', async () => {
    const provider = await createProvider('thinking', 'responses')

    expect(await bodyOf(provider.generation('model', { reasoning: 'enabled', effort: 'high' }))).toMatchObject({ reasoning: { effort: 'high' } })
  })
})
