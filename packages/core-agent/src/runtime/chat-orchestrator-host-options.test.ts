import type { GenerationProvider } from '@proj-airi/provider-inference'

import type { AssistantTurn, Conversation } from '../messages/types'
import type { ChatHistoryItem, ChatStreamEventContext } from '../types/chat'
import type { StreamOptions } from '../types/llm'
import type { ChatOrchestratorRuntimeDeps } from './chat-orchestrator-runtime'

import { chat } from '@xsai/text-chat'
import { describe, expect, it, vi } from 'vitest'

import { createChatOrchestratorRuntime } from './chat-orchestrator-runtime'

const provider: GenerationProvider = {
  generation: model => ({ protocol: 'chat-completions', model: chat({ model, baseURL: 'https://example.com/' }), config: { model, baseURL: 'https://example.com/' } }),
}

type Stream = (model: string, chatProvider: GenerationProvider, conversation: Conversation, options?: StreamOptions) => Promise<void>

function createHarness(options: Partial<Pick<ChatOrchestratorRuntimeDeps, 'getSystemPrompt' | 'projectHistory' | 'onTimelineMarker'>> = {}) {
  const messages: Record<string, ChatHistoryItem[]> = {}
  const stream = vi.fn<Stream>(async (_model, _provider, _conversation, streamOptions) => {
    await streamOptions?.onStreamEvent?.({ type: 'text-delta', text: 'reply' })
    await streamOptions?.onStreamEvent?.({ type: 'finish' })
  })
  const runtime = createChatOrchestratorRuntime({
    session: {
      getSessionMessages: sessionId => messages[sessionId] ?? [],
      commitAssistantMessage: async (sessionId, message) => {
        (messages[sessionId] ??= []).push(message)
      },
      commitUserMessage: async (sessionId, message) => {
        (messages[sessionId] ??= []).push(message)
        return { status: 'inserted', messageId: message.id }
      },
      getSessionGeneration: () => 1,
    },
    context: { ingest: vi.fn(), snapshot: () => ({}) },
    foregroundStream: { patch: vi.fn(), reset: vi.fn() },
    llm: { stream },
    getActiveSessionId: () => 'session-1',
    getActiveProvider: () => 'mock-provider',
    ...options,
  })
  const prompt = (call = 0) => JSON.stringify(stream.mock.calls[call]?.[2])
  return { runtime, messages, stream, prompt }
}

describe('chat orchestrator host options', () => {
  it('forwards the decision-step budget to the Core Agent stream', async () => {
    const harness = createHarness()

    await harness.runtime.ingest('Continue the task.', { model: 'test', chatProvider: provider, maxSteps: 12 })

    expect(harness.stream.mock.calls[0]?.[3]?.maxSteps).toBe(12)
  })

  // A notice tells the conversation about earlier work. History keeps it marked as a notice, never as owner speech.
  it('stores a notice with its source, marks it in every prompt, and marks the reply as proactive', async () => {
    const harness = createHarness()

    await harness.runtime.ingest('The task finished.', { model: 'test', chatProvider: provider, notice: { source: 'recipe:Research' } })
    await harness.runtime.ingest('what did it find?', { model: 'test', chatProvider: provider })

    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
    expect(harness.messages['session-1']?.[0]).toMatchObject({ content: 'The task finished.', notice: { source: 'recipe:Research' } })
    expect(harness.messages['session-1']?.[1]).toMatchObject({ proactive: { source: 'recipe:Research' } })
    expect(harness.messages['session-1']?.[1]).toMatchObject({ slices: [{ type: 'text', text: 'reply' }] })
    expect(harness.prompt(0)).toContain('[Notice from recipe:Research, not a message from the owner.]')
    expect(harness.prompt(0)).toContain('Speak about this notice only if it fits now')
    // A later turn still knows the result, and only the request that delivered the notice offers silence.
    expect(harness.prompt(1)).toContain('[Notice from recipe:Research, not a message from the owner.]')
    expect(harness.prompt(1)).not.toContain('Speak about this notice only if it fits now')
    expect(harness.stream.mock.calls[1]?.[2].turns.find(turn => turn.type === 'user' && turn.notice)).toMatchObject({ notice: { source: 'recipe:Research' } })
  })

  // An autonomous turn runs often. A stored notice for each turn fills history, so only the request reads it.
  it('keeps a transient notice out of history, but stores its reply', async () => {
    const harness = createHarness()
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('Quiet turn.', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true } })
    await harness.runtime.ingest('Talk turn.', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true } })
    await harness.runtime.ingest('hello', { model: 'test', chatProvider: provider })

    expect(harness.prompt(0)).toContain('Quiet turn.')
    expect(harness.prompt(1)).toContain('Talk turn.')
    expect(harness.prompt(1)).not.toContain('Quiet turn.')
    expect(harness.prompt(2)).not.toContain('Talk turn.')
    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['assistant', 'user', 'assistant'])
    expect(harness.messages['session-1']?.[0]).toMatchObject({ proactive: { source: 'initiative' } })
  })

  it('leaves stored system messages out of the prompt, and reads identity per session', async () => {
    const harness = createHarness({ getSystemPrompt: sessionId => `identity of ${sessionId}` })
    harness.messages['session-1'] = [
      { role: 'system', content: 'stored identity', id: 'system' },
    ]

    await harness.runtime.ingest('main question', { model: 'test', chatProvider: provider })

    expect(harness.prompt()).toContain('identity of session-1')
    expect(harness.prompt()).not.toContain('stored identity')
    expect(harness.prompt()).toContain('main question')
  })

  // A long session sends a summary and the recent messages. The stored history must stay whole for the chat view.
  it('sends the projected history with its summary after the identity, and keeps the stored history whole', async () => {
    const harness = createHarness({
      getSystemPrompt: () => 'identity',
      projectHistory: (_sessionId, messages) => ({ messages: messages.slice(-1), summary: 'The owner talked about a trip.' }),
    })
    harness.messages['session-1'] = [
      { role: 'user', content: 'old question', id: 'old-user' },
      { role: 'assistant', content: 'old answer', id: 'old-assistant', slices: [], tool_results: [] },
    ]

    await harness.runtime.ingest('new question', { model: 'test', chatProvider: provider })

    const conversation = harness.stream.mock.calls[0]?.[2]
    expect(conversation?.turns.map(turn => turn.id)).toEqual(['system-identity', 'history-summary', expect.any(String)])
    expect(harness.prompt()).toContain('The owner talked about a trip.')
    expect(harness.prompt()).toContain('new question')
    expect(harness.prompt()).not.toContain('old question')
    expect(harness.messages['session-1']?.map(message => message.id)).toEqual(['old-user', 'old-assistant', expect.any(String), expect.any(String)])
  })

  // Like a slash command, an invoked skill joins the owner's message and stays there for later requests.
  it('stores invoked skills with the user message and keeps their steps in later prompts', async () => {
    const harness = createHarness()

    await harness.runtime.ingest('/focus plan my day', { model: 'test', chatProvider: provider, skills: [{ kind: 'steps', name: 'Focus', instructions: 'Give one next step.' }] })
    await harness.runtime.ingest('and then?', { model: 'test', chatProvider: provider })

    expect(harness.messages['session-1']?.[0]).toMatchObject({ role: 'user', content: '/focus plan my day', skills: [{ kind: 'steps', name: 'Focus', instructions: 'Give one next step.' }] })
    expect(harness.prompt(0)).toContain('Give one next step.')
    expect(harness.prompt(1)).toContain('[The owner used the skill \\"Focus\\".')
  })

  it('stores no reply for an empty answer, but keeps a notice reply that only called a tool', async () => {
    const harness = createHarness()
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'tool-call', toolCallId: 'look', toolCallType: 'function', toolName: 'look', args: '{}' })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('first', { model: 'test', chatProvider: provider })
    await harness.runtime.ingest('second', {
      model: 'test',
      chatProvider: provider,
      notice: { source: 'recipe:Research' },
    })

    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['user', 'user', 'assistant'])
  })

  // https://github.com/moeru-ai/airi/issues/2988
  // ROOT CAUSE:
  //
  // Raw provider text can contain ACT markers that parsing removes.
  // Before this fix, `fullText.trim()` treated those markers as visible replies.
  //
  // We now check parsed text, stickers, and tool calls before storing notice replies.
  // After this fix, replies without visible output stay silent.
  it('does not store an Issue #2988 notice reply that only contains reasoning and an ACT marker', async () => {
    const harness = createHarness()
    const generatedTurn: AssistantTurn = {
      type: 'assistant',
      id: 'turn-1',
      status: 'completed',
      rounds: [{ id: 'round-1', content: [], toolInvocations: [], projectionIssues: [] }],
    }
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'text-delta', text: '<think>Reasoning.</think><|ACT {"emotion":"neutral"}|>' })
      await streamOptions?.onGeneratedTurn?.(generatedTurn)
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('The task finished.', {
      model: 'test',
      chatProvider: provider,
      notice: { source: 'recipe:Research' },
    })

    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['user'])
  })

  // A reminder must reach the owner as speech. The host sees the missing reply and tries again.
  it('asks a must-speak notice to speak, and stores no reply that has no text', async () => {
    const harness = createHarness()
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'tool-call', toolCallId: 'look', toolCallType: 'function', toolName: 'look', args: '{}' })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('Reminder: medicine time', {
      model: 'test',
      chatProvider: provider,
      notice: { source: 'mission:reminder', mustSpeak: true },
    })

    expect(harness.prompt(0)).toContain('Tell the owner about this notice now, in your own words.')
    expect(harness.prompt(0)).not.toContain('or stay quiet')
    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['user'])
  })

  it('speaks a fixed reply without a model call', async () => {
    const harness = createHarness()
    const speaks: ChatStreamEventContext['speaks'][] = []
    harness.runtime.hooks.onBeforeSend(async (_message, context) => {
      speaks.push(context.speaks)
    })

    await harness.runtime.ingest('The reminder was not spoken.', {
      model: 'test',
      chatProvider: provider,
      notice: { source: 'mission:reminder:fixed', mustSpeak: true, reply: 'Reminder: medicine time' },
    })

    expect(harness.stream).not.toHaveBeenCalled()
    expect(speaks).toEqual([true])
    expect(harness.messages['session-1']?.[1]).toMatchObject({
      proactive: { source: 'mission:reminder:fixed' },
      slices: [{ type: 'text', text: 'Reminder: medicine time' }],
    })
  })

  it('keeps a notice reply that only contains a valid sticker', async () => {
    const harness = createHarness()
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      await streamOptions?.onStreamEvent?.({ type: 'text-delta', text: '<|STICKER wave|>' })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('The task finished.', {
      model: 'test',
      chatProvider: provider,
      notice: { source: 'recipe:Research' },
      stickers: [{ id: 'wave', description: 'A wave' }],
    })

    expect(harness.messages['session-1']?.map(message => message.role)).toEqual(['user', 'assistant'])
    expect(harness.messages['session-1']?.[1]).toMatchObject({ slices: [{ type: 'sticker', stickerId: 'wave' }] })
  })

  // The owner hears local replies and notice replies. A scene reply returns as text, and background work stays silent.
  // The context marks a notice, so the host can tell it from a reply to the owner.
  it('speaks only the replies to the owner, and marks a notice reply', async () => {
    const harness = createHarness()
    const replies: Array<Pick<ChatStreamEventContext, 'speaks'> & { notice?: unknown }> = []
    harness.runtime.hooks.onBeforeSend(async (_message, context) => {
      replies.push({ speaks: context.speaks, notice: context.message.role === 'user' ? context.message.notice : undefined })
    })

    await harness.runtime.ingest('local', { model: 'test', chatProvider: provider })
    await harness.runtime.ingest('scene', { model: 'test', chatProvider: provider, scene: true }, 'scene-session')
    await harness.runtime.ingest('task', { model: 'test', chatProvider: provider, background: true }, 'recipe-session')
    await harness.runtime.ingest('The task finished.', { model: 'test', chatProvider: provider, notice: { source: 'recipe:Research' } })

    expect(replies).toEqual([
      { speaks: true, notice: undefined },
      { speaks: false, notice: undefined },
      { speaks: false, notice: undefined },
      { speaks: true, notice: { source: 'recipe:Research' } },
    ])
  })

  // The character notes the screen with markers. A reply with markers only stays silent, and its markers still count.
  it('reports timeline markers, also from a silent reply, and keeps them out of the stored text', async () => {
    const markers: Array<{ kind: string, text: string }> = []
    const harness = createHarness({ onTimelineMarker: event => markers.push({ kind: event.kind, text: event.text }) })
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      for (const text of ['<|SCENE ranked match, mid lane|>', '<|NOTE first blood|>', '<|NOTE dragon taken|>', '<|NOTE third note|>'])
        await streamOptions?.onStreamEvent?.({ type: 'text-delta', text })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      for (const text of ['Nice play! ', '<|NOTE won the fight|>'])
        await streamOptions?.onStreamEvent?.({ type: 'text-delta', text })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('Autonomous turn', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true } })
    expect(harness.messages['session-1'] ?? []).toEqual([])
    await harness.runtime.ingest('Autonomous turn', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true } })

    expect(markers).toEqual([
      { kind: 'scene', text: 'ranked match, mid lane' },
      { kind: 'note', text: 'first blood' },
      { kind: 'note', text: 'dragon taken' },
      { kind: 'note', text: 'won the fight' },
    ])
    const reply = harness.messages['session-1']?.at(-1)
    expect(reply).toMatchObject({ role: 'assistant', content: 'Nice play! ' })
    expect(reply?.role === 'assistant' && reply.categorization?.speech).toBe('Nice play! ')
  })

  it('reports the cast marker of a reply, and keeps it out of the stored text', async () => {
    const markers: Array<{ kind: string, text: string }> = []
    const harness = createHarness({ onTimelineMarker: event => markers.push({ kind: event.kind, text: event.text }) })
    harness.stream.mockImplementationOnce(async (_model, _provider, _conversation, streamOptions) => {
      for (const text of ['Here we go! ', '<|CAST the owner plays Ambessa. Opponents: Leona|>'])
        await streamOptions?.onStreamEvent?.({ type: 'text-delta', text })
      await streamOptions?.onStreamEvent?.({ type: 'finish' })
    })

    await harness.runtime.ingest('Autonomous turn', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true } })

    expect(markers).toEqual([{ kind: 'cast', text: 'the owner plays Ambessa. Opponents: Leona' }])
    const reply = harness.messages['session-1']?.at(-1)
    expect(reply).toMatchObject({ role: 'assistant', content: 'Here we go! ' })
    expect(reply?.role === 'assistant' && reply.categorization?.speech).toBe('Here we go! ')
  })

  // A scene anchor stays the same across autonomous turns, so it sits at a fixed place near the start of the request.
  it('puts the anchor of a notice right after the system prompt, and keeps it out of history', async () => {
    const harness = createHarness({ getSystemPrompt: () => 'identity' })

    await harness.runtime.ingest('Autonomous turn', { model: 'test', chatProvider: provider, notice: { source: 'initiative', transient: true, anchor: { text: 'The anchor of the current scene', image: 'data:image/jpeg;base64,AAAA' } } })

    const conversation = harness.stream.mock.calls[0]?.[2]
    expect(conversation?.turns[0]).toMatchObject({ type: 'system', authority: 'system' })
    expect(conversation?.turns[1]).toMatchObject({ id: 'notice-anchor', type: 'user', content: [{ type: 'tagged-text', text: 'The anchor of the current scene' }, { type: 'image', url: 'data:image/jpeg;base64,AAAA' }] })
    expect(JSON.stringify(harness.messages['session-1'] ?? [])).not.toContain('AAAA')
  })

  // A screen talk lets a reply see the screen. A frame of the screen must stay off the disk, like the frames of a notice.
  it('adds the screen of a request to the owner message of that request only, and keeps it out of history', async () => {
    const harness = createHarness()

    await harness.runtime.ingest('What is this?', { model: 'test', chatProvider: provider, screen: { text: 'The owner\'s screen', image: 'data:image/jpeg;base64,BBBB' } })
    await harness.runtime.ingest('And now?', { model: 'test', chatProvider: provider })

    const first = harness.stream.mock.calls[0]?.[2]
    expect(first?.turns.at(-1)).toMatchObject({ type: 'user', content: expect.arrayContaining([{ type: 'tagged-text', tag: 'app-context', text: 'The owner\'s screen' }, { type: 'image', url: 'data:image/jpeg;base64,BBBB' }]) })
    expect(harness.prompt(1)).not.toContain('BBBB')
    expect(JSON.stringify(harness.messages['session-1'] ?? [])).not.toContain('BBBB')
  })
})
