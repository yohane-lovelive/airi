import type { GenerationProvider, GenerationRequest } from '@proj-airi/provider-inference'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { providerOpenCodeGo } from '.'

const config = { apiKey: 'test-key' }
const context = { t: (key: string) => key }

async function generationOf(model: string, options?: Parameters<GenerationProvider['generation']>[1]) {
  const provider = await providerOpenCodeGo.createProvider(config) as GenerationProvider
  const request = provider.generation(model, options)
  if (request.protocol !== 'chat-completions')
    throw new Error('OpenCode Go uses the chat completions protocol.')
  return request
}

/** What a generation request sends, with the reasoning option that the chat runtime passes on. */
async function sentBy(request: GenerationRequest) {
  const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
  const stream = await request.model({ input: [{ role: 'user', content: 'hello' }], reasoningEffort: request.config.reasoningEffort })
  // The request starts with the first read.
  await stream.getReader().read().catch(() => {})
  const [url, init] = network.mock.lastCall!
  network.mockRestore()
  return { url, headers: new Headers(init?.headers), body: await new Response(init?.body).json() as Record<string, unknown> }
}

async function bodyOf(request: GenerationRequest) {
  return (await sentBy(request)).body
}

describe('providerOpenCodeGo', () => {
  beforeEach(() => {
    // The desktop app reaches the relay through its custom scheme. The web app needs a page origin, which Node lacks.
    vi.stubEnv('RUNTIME_ENVIRONMENT', 'electron')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('sends each request to the relay with the key of the owner', async () => {
    const { url, headers, body } = await sentBy(await generationOf('gpt-6-luna'))

    expect(url).toBe('airi-relay://opencode-go/chat/completions')
    expect(headers.get('Authorization')).toBe('Bearer test-key')
    expect(body.model).toBe('gpt-6-luna')
  })

  it('turns reasoning off with the field that each model reads', async () => {
    const off = { reasoning: 'disabled' } as const

    expect(await bodyOf(await generationOf('gpt-6-luna', off))).toMatchObject({ reasoning_effort: 'none' })
    expect(await bodyOf(await generationOf('deepseek-v4.1-flash', off))).toMatchObject({ thinking: { type: 'disabled' } })
    expect(await bodyOf(await generationOf('minimax-m3.1-flash', off))).toMatchObject({ reasoning_effort: 'minimal' })
  })

  it('asks for the effort of the owner when reasoning is on', async () => {
    expect(await bodyOf(await generationOf('gpt-6-luna', { reasoning: 'enabled', effort: 'high' }))).toMatchObject({ reasoning_effort: 'high' })
    expect(await bodyOf(await generationOf('gpt-6-luna', { reasoning: 'enabled' }))).toMatchObject({ reasoning_effort: 'medium' })
    expect(await bodyOf(await generationOf('mimo-v2.6-pro', { reasoning: 'enabled', effort: 'high' }))).toMatchObject({ thinking: { type: 'enabled' } })
  })

  // A wrong reasoning field gives HTTP 400, so a model with an unknown field gets none.
  it('sends no reasoning field for a model that is not in its list', async () => {
    const body = await bodyOf(await generationOf('kimi-k3', { reasoning: 'disabled' }))

    expect(body).not.toHaveProperty('reasoning_effort')
    expect(body).not.toHaveProperty('thinking')
  })

  it('sends no reasoning field when the caller gives no reasoning choice', async () => {
    expect(await bodyOf(await generationOf('gpt-6-luna'))).not.toHaveProperty('reasoning_effort')
  })

  it('reads from the model list which models read images', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      object: 'list',
      data: [
        { id: 'gpt-6-luna', name: 'GPT-6 Luna', description: 'A small model.', modalities: { input: ['text', 'image/jpeg', 'image/png'] }, limit: { context: 1_050_000 } },
        { id: 'glm-5.3', modalities: { input: ['text'] } },
        { id: 'unknown-input' },
      ],
    }))
    const provider = await providerOpenCodeGo.createProvider(config)

    const models = await providerOpenCodeGo.extraMethods!.listModels!(config, provider, context)

    expect(fetchMock).toHaveBeenCalledWith('airi-relay://opencode-go/models', { headers: { Authorization: 'Bearer test-key' } })
    expect(models).toEqual([
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', provider: 'opencode-go', description: 'A small model.', contextLength: 1_050_000, inputModalities: ['text', 'image'], metadata: { abilities: { vision: true } } },
      { id: 'glm-5.3', name: 'glm-5.3', provider: 'opencode-go', description: undefined, contextLength: undefined, inputModalities: ['text'], metadata: { abilities: { vision: false } } },
      { id: 'unknown-input', name: 'unknown-input', provider: 'opencode-go', description: undefined, contextLength: undefined, inputModalities: undefined, metadata: undefined },
    ])
  })

  it('reports a failed model list with its status', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('no', { status: 401 }))
    const provider = await providerOpenCodeGo.createProvider(config)

    await expect(providerOpenCodeGo.extraMethods!.listModels!(config, provider, context)).rejects.toThrow('HTTP 401')
  })

  it('gives the relay URL to the shared validators, which read the base URL from the config', async () => {
    const validators = await Promise.all(providerOpenCodeGo.validators!.validateConfig!.map(create => create(context)))

    const results = await Promise.all(validators.map(validator => validator.validator(config, context)))

    expect(results.map(result => result.valid)).toEqual([true])
  })

  it('is not offered in the mobile app, which has no relay', async () => {
    vi.stubEnv('RUNTIME_ENVIRONMENT', 'capacitor')

    expect(await providerOpenCodeGo.isAvailableBy!()).toBe(false)
  })
})
