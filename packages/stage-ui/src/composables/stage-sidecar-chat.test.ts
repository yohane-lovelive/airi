import type { ChatFeedEntry } from '@proj-airi/stage-shared/stage-sidecar'

import type { ChatHistoryItem, StreamingAssistantMessage } from '../types/chat'

import { CHAT_FEED_LIMITS, parseHostMessage } from '@proj-airi/stage-shared/stage-sidecar'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { chatFeedEntries, useStageSidecarChat } from './stage-sidecar-chat'

const names = { assistant: 'AIRI', user: 'You' }

function owner(text: string, id?: string): ChatHistoryItem {
  return { role: 'user', content: text, id }
}

function reply(text: string, id?: string): StreamingAssistantMessage {
  return { role: 'assistant', content: '', slices: text ? [{ type: 'text', text }] : [], tool_results: [], id }
}

describe('chatFeedEntries', () => {
  it('gives the lines of the owner and of the character, the oldest first', () => {
    const entries = chatFeedEntries([owner('Hello'), reply('Hi there')], undefined, names)

    expect(entries).toEqual([
      { role: 'user', name: 'You', text: 'Hello' },
      { role: 'assistant', name: 'AIRI', text: 'Hi there' },
    ])
  })

  it('leaves out what the two did not say', () => {
    const messages: ChatHistoryItem[] = [
      { role: 'system', content: 'You are AIRI.' },
      owner('Start'),
      { role: 'user', content: 'A background task ended.', notice: { source: 'task' } },
      { role: 'tool', content: 'result', tool_call_id: 'call-1' },
      { role: 'error', content: 'Remote sent 404 response' },
      reply(''),
      reply('  Done  '),
    ]

    const entries = chatFeedEntries(messages, undefined, names)

    expect(entries).toEqual([
      { role: 'user', name: 'You', text: 'Start' },
      { role: 'assistant', name: 'AIRI', text: 'Done' },
    ])
  })

  it('takes only the text of a message with an image', () => {
    const message: ChatHistoryItem = {
      role: 'user',
      content: [
        { type: 'text', text: 'Look at this' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    }

    expect(chatFeedEntries([message], undefined, names)).toEqual([{ role: 'user', name: 'You', text: 'Look at this' }])
  })

  it('adds the reply that AIRI writes now as the newest line', () => {
    const entries = chatFeedEntries([owner('Hello')], reply('Hi th', 'reply-1'), names)

    expect(entries).toEqual([
      { role: 'user', name: 'You', text: 'Hello' },
      { role: 'assistant', name: 'AIRI', text: 'Hi th' },
    ])
  })

  it('adds no line for a reply with no text yet', () => {
    expect(chatFeedEntries([owner('Hello')], reply('', 'reply-1'), names)).toHaveLength(1)
  })

  it('shows a stored reply one time, with the newer of its two texts', () => {
    const messages = [owner('Hello'), reply('Hi', 'reply-1')]

    expect(chatFeedEntries(messages, reply('Hi there', 'reply-1'), names).map(entry => entry.text)).toEqual(['Hello', 'Hi there'])
    expect(chatFeedEntries([owner('Hello'), reply('Hi there, owner', 'reply-1')], reply('Hi there', 'reply-1'), names).map(entry => entry.text)).toEqual(['Hello', 'Hi there, owner'])
  })

  it('keeps the newest lines when the chat has more than the feed holds', () => {
    const messages = Array.from({ length: CHAT_FEED_LIMITS.entries + 3 }, (_, index) => owner(`line ${index}`))

    const entries = chatFeedEntries(messages, undefined, names)

    expect(entries).toHaveLength(CHAT_FEED_LIMITS.entries)
    expect(entries[0].text).toBe('line 3')
    expect(entries.at(-1)?.text).toBe(`line ${CHAT_FEED_LIMITS.entries + 2}`)
  })

  it('keeps the end of a long text, inside the limit of the protocol', () => {
    const text = `${'a'.repeat(CHAT_FEED_LIMITS.textLength)}the end`

    const [entry] = chatFeedEntries([reply(text)], undefined, names)

    expect(entry.text).toHaveLength(CHAT_FEED_LIMITS.textLength)
    expect(entry.text.startsWith('…a')).toBe(true)
    expect(entry.text.endsWith('the end')).toBe(true)
  })

  it('does not start a cut text with half of a character', () => {
    // Each emoji takes two code units, so a cut at an odd place falls inside one of them.
    const text = `${'😀'.repeat(CHAT_FEED_LIMITS.textLength)}`

    const [entry] = chatFeedEntries([reply(text)], undefined, names)

    expect(entry.text.length).toBeLessThanOrEqual(CHAT_FEED_LIMITS.textLength)
    expect(entry.text.codePointAt(1)).toBe('😀'.codePointAt(0))
  })

  it('gives a feed that the protocol accepts, also with a long name', () => {
    const entries = chatFeedEntries([owner('Hello'), reply('Hi')], undefined, { assistant: 'n'.repeat(200), user: 'You' })

    expect(entries[1].name).toHaveLength(CHAT_FEED_LIMITS.nameLength)
    expect(() => parseHostMessage({ type: 'host.chat.feed', payload: { entries } })).not.toThrow()
  })
})

describe('useStageSidecarChat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(initiallyActive = true) {
    const active = ref(initiallyActive)
    const messages = ref<ChatHistoryItem[]>([owner('Hello')])
    const streamingMessage = ref<StreamingAssistantMessage>()
    const sent: ChatFeedEntry[][] = []
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    scope.run(() => useStageSidecarChat({ active, messages, streamingMessage, names, send: entries => sent.push(entries) }))
    const texts = () => sent.map(entries => entries.map(entry => entry.text))
    return { active, messages, scope, sent, streamingMessage, texts }
  }

  it('sends nothing while no sidecar draws the character', async () => {
    const { messages, sent } = setup(false)

    messages.value = [...messages.value, reply('Hi')]
    await nextTick()
    vi.advanceTimersByTime(1000)

    expect(sent).toHaveLength(0)
  })

  it('sends the chat when a sidecar starts', async () => {
    const { active, texts } = setup(false)

    active.value = true
    await nextTick()

    expect(texts()).toEqual([['Hello']])
  })

  it('sends a new line at once after a quiet time', async () => {
    const { messages, texts } = setup()
    vi.advanceTimersByTime(1000)

    messages.value = [...messages.value, reply('Hi')]
    await nextTick()

    expect(texts()).toEqual([['Hello'], ['Hello', 'Hi']])
  })

  it('sends a reply that grows fast at most one time in the gap, and then its newest text', async () => {
    const { streamingMessage, texts } = setup()

    for (const text of ['H', 'Hi', 'Hi t', 'Hi there']) {
      streamingMessage.value = reply(text, 'reply-1')
      await nextTick()
    }
    expect(texts()).toEqual([['Hello']])

    vi.advanceTimersByTime(200)
    expect(texts()).toEqual([['Hello'], ['Hello', 'Hi there']])
  })

  it('does not send the same lines again when a finished reply moves into the session', async () => {
    const { messages, streamingMessage, sent } = setup()
    vi.advanceTimersByTime(1000)
    streamingMessage.value = reply('Hi there', 'reply-1')
    await nextTick()
    vi.advanceTimersByTime(1000)
    expect(sent).toHaveLength(2)

    messages.value = [...messages.value, reply('Hi there', 'reply-1')]
    streamingMessage.value = reply('')
    await nextTick()
    vi.advanceTimersByTime(1000)

    expect(sent).toHaveLength(2)
  })

  it('sends the same chat again to a sidecar that comes back', async () => {
    const { active, texts } = setup()
    vi.advanceTimersByTime(1000)

    active.value = false
    await nextTick()
    active.value = true
    await nextTick()

    expect(texts()).toEqual([['Hello'], ['Hello']])
  })

  it('sends nothing after its scope ends', async () => {
    const { messages, scope, sent } = setup()
    messages.value = [...messages.value, reply('Hi')]
    await nextTick()

    scope.stop()
    vi.advanceTimersByTime(1000)

    expect(sent).toHaveLength(1)
  })
})
