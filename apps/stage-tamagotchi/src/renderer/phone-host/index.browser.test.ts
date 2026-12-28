import type { createContext } from '@moeru/eventa'
import type { ChatHistoryItem } from '@proj-airi/stage-ui/types/chat'

import type { PhoneChatLine, PhonePresence, PhoneScreen } from '../../shared/phone/live'

import { defineInvoke, defineInvokeHandler } from '@moeru/eventa'
import { encodeBase64 } from '@moeru/std/base64'
import { useCompanionStore } from '@proj-airi/stage-ui/stores/companion'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useOwnerTypingStore } from '@proj-airi/stage-ui/stores/owner-typing'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'

import { electronCompanionPutAway } from '../../shared/eventa/companion'
import { phoneLineAttach, phoneLineClosed, phoneLineOpened, phoneLineReceived, phoneLineSend } from '../../shared/eventa/phone'
import { hostApprovalDecide, hostApprovalList } from '../../shared/eventa/terminal-approval'
import { phoneCallCharacter, phoneChatChanged, phoneDecideApproval, phoneHeard, phoneListen, phonePresence, phoneScreenChanged, phoneSendMessage, phoneVoiceBlock, phoneVoiceDropped, phoneVoiceSealed } from '../../shared/phone/live'
import { initializePhoneHost } from './index'
import { createLineContext } from './socket'

/** The type arguments make the context invocable, so `defineInvokeHandler` accepts it. */
type MemoryContext = ReturnType<typeof createContext<unknown, { raw?: unknown }>>

const state = vi.hoisted(() => ({
  submit: vi.fn(async (_request: { messageId: string, text: string }) => {}),
  cancelTurn: vi.fn(async () => {}),
  messages: [] as unknown[],
  sessions: {} as Record<string, unknown>,
  open: 'session-1',
}))

// The chat store owns the model call, and the session store owns the database. Both are the boundary here.
vi.mock('@proj-airi/stage-ui/stores/chat', () => ({
  useChatStore: () => ({ submit: state.submit, cancelTurn: state.cancelTurn, activeTurns: [{ sessionId: 'session-1', turnId: 'turn-1' }], activeChatReady: true, activeChatArchived: false, sending: false }),
}))
vi.mock('@proj-airi/stage-ui/stores/chat/session-store', () => ({
  useChatSessionStore: () => ({
    get activeSessionId() { return state.open },
    messages: state.messages,
    sessionMetas: state.sessions,
    characterMembersOf: () => ['card-1'],
    setActiveSession: async (sessionId: string) => void (state.open = sessionId),
  }),
}))

const present: PhonePresence = { visible: true, sound: true, scene: true, idleMs: 0, typing: false }

let pinia: ReturnType<typeof createPinia>

/** Runs the host, and opens one line from a phone through a stand-in for the main process. */
async function openPhone() {
  const { createContext } = await import('@moeru/eventa')
  const app: MemoryContext = createContext()
  const attached = vi.fn()
  const decided = vi.fn()
  const putAway = vi.fn()
  defineInvokeHandler(app, phoneLineAttach, attached)
  defineInvokeHandler(app, electronCompanionPutAway, putAway)
  defineInvokeHandler(app, hostApprovalDecide, decided)
  defineInvokeHandler(app, hostApprovalList, () => [
    { kind: 'hermes-agent', actionId: 'hermes', request: 'Clean the folder', command: 'rm old.txt', description: 'Removes a file' },
    { kind: 'confirmation', actionId: 'desktop', summary: 'Click the button' },
  ] as never)
  const phone = createLineContext(text => app.emit(phoneLineReceived, { line: 'line-1', text }))
  defineInvokeHandler(app, phoneLineSend, ({ text }) => void phone.receive(text))

  let screen: PhoneScreen | undefined
  let lines: PhoneChatLine[] = []
  phone.context.on(phoneScreenChanged, ({ body }) => void (screen = body))
  phone.context.on(phoneChatChanged, ({ body }) => void (lines = body!.lines))

  // The host starts with its window, long before a phone connects. Some stores need the component.
  let host!: ReturnType<typeof initializePhoneHost>
  const window = createApp({
    setup() {
      host = initializePhoneHost(app as never)
      return () => undefined
    },
  }).use(pinia).use(createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }))
  window.mount(document.createElement('div'))
  onTestFinished(() => window.unmount())
  app.emit(phoneLineOpened, { line: 'line-1' })
  const close = () => app.emit(phoneLineClosed, { line: 'line-1' })
  onTestFinished(close)
  return { app, host, close, phone: phone.context, attached, decided, putAway, screen: () => screen, lines: () => lines }
}

describe('phone host', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    onTestFinished(() => disposePinia(pinia))
    state.messages = []
    state.sessions = {}
    state.open = 'session-1'
    vi.clearAllMocks()
  })

  it('shows the conversation and the place of the character to the phone', async () => {
    state.messages = [{ role: 'user', id: 'hello', content: 'おはよう' }] satisfies Partial<ChatHistoryItem>[]
    const { attached, screen, lines } = await openPhone()

    await expect.poll(lines).toEqual([{ id: 'hello', role: 'user', text: 'おはよう' }])
    await expect.poll(() => screen()?.approvals.length).toBe(2)
    expect(screen()).toMatchObject({ place: 'pc', chatReady: true, replying: true })
    expect(attached).toHaveBeenCalledOnce()

    useCompanionStore().shown = false
    await expect.poll(() => screen()?.place).toBe('phone')
  })

  it('takes a message as the owner, ends the reply before it, and answers on the phone', async () => {
    const { phone } = await openPhone()
    await defineInvoke(phone, phoneSendMessage)({ text: ' 今日の予定は？ ' })

    expect(state.cancelTurn).toHaveBeenCalledWith({ sessionId: 'session-1', turnId: 'turn-1' })
    const [request] = state.submit.mock.calls[0]!
    expect(request).toMatchObject({ sessionId: 'session-1', text: '今日の予定は？' })
    expect(useCompanionStore().soundsRemotely(request.messageId)).toBe(true)
  })

  it('goes on with the conversation that the owner used last on any device, only while she is put away', async () => {
    state.sessions = {
      'session-1': { sessionId: 'session-1', summary: { lastAt: 1 } },
      'session-2': { sessionId: 'session-2', summary: { lastAt: 2 } },
    }
    const companion = useCompanionStore()
    const { phone } = await openPhone()
    const cards = useAiriCardStore()
    cards.cards.set('card-1', { name: 'A', version: '1', extensions: {} } as never)
    const activateCard = vi.spyOn(cards, 'activateCard').mockResolvedValue(true)
    await defineInvoke(phone, phonePresence)(present)
    expect(state.open).toBe('session-1')

    companion.shown = false
    await expect.poll(() => state.open).toBe('session-2')
    expect(activateCard).toHaveBeenCalledWith('card-1')

    await defineInvoke(phone, phoneSendMessage)({ text: '続きを話そう' })
    expect(state.submit.mock.calls[0]![0]).toMatchObject({ sessionId: 'session-2' })
  })

  it('has her on the phone while the page shows there, and not after the line closes', async () => {
    const companion = useCompanionStore()
    const { phone, host, close } = await openPhone()
    const report = defineInvoke(phone, phonePresence)
    expect(companion.remote).toBeUndefined()
    expect(host.idleMs()).toBe(Number.POSITIVE_INFINITY)

    await report(present)
    expect(companion.remote).toMatchObject({ scene: expect.anything(), playback: expect.anything() })
    expect(host.idleMs()).toBeLessThan(1_000)

    await report({ ...present, scene: false, sound: false })
    expect(companion.remote).toEqual({})

    await report({ ...present, visible: false })
    expect(companion.remote).toBeUndefined()

    await report(present)
    close()
    expect(companion.remote).toBeUndefined()
  })

  it('counts a phone that stopped to report as gone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    const companion = useCompanionStore()
    const { phone } = await openPhone()
    await defineInvoke(phone, phonePresence)(present)

    vi.advanceTimersByTime(44_000)
    expect(companion.remote).toBeDefined()
    vi.advanceTimersByTime(2_000)
    expect(companion.remote).toBeUndefined()
  })

  it('lets the phone allow an action of hermes, and only refuse an action on the desktop', async () => {
    const { phone, screen, decided } = await openPhone()
    await expect.poll(() => screen()?.approvals.length).toBe(2)
    const decide = defineInvoke(phone, phoneDecideApproval)

    await decide({ id: 'hermes', approved: true })
    await expect(decide({ id: 'desktop', approved: true })).rejects.toThrow('only on the PC')
    await decide({ id: 'desktop', approved: false })
    await expect(decide({ id: 'unknown', approved: true })).rejects.toThrow('no longer waits')

    expect(decided.mock.calls.map(([body]) => body)).toEqual([{ actionId: 'hermes', approved: true }, { actionId: 'desktop', approved: false }])
  })

  describe('the voice of the owner', () => {
    /** Stands for the speech recognition. It writes one word for each block. The host made the store, which needs a component. */
    function giveRecognition() {
      const hearing = useHearingStore()
      hearing.enabled = true
      hearing.activeTranscriptionProvider = 'browser-web-speech-api'
      onTestFinished(() => hearing.resetState())
      const recording: { samples: number[], signal?: AbortSignal } = { samples: [] }
      vi.spyOn(hearing, 'createTranscriber').mockReturnValue({
        transcribe({ audio, signal }) {
          recording.signal = signal
          let revision = 0
          const update = (final: boolean) => ({ type: 'update' as const, revision: ++revision, segments: [{ id: 'speech-0', revision, text: 'word '.repeat(recording.samples.length), tokens: [], final }] })
          return new ReadableStream({
            async start(output) {
              signal.addEventListener('abort', () => output.error(signal.reason))
              for await (const block of audio) {
                recording.samples.push(block.channels[0]!.length)
                output.enqueue(update(false))
              }
              output.enqueue(update(true))
              output.enqueue({ type: 'complete', revision })
              output.close()
            },
          })
        },
      })
      return recording
    }
    const block = encodeBase64(new Uint8Array(3200))

    it('becomes text while the owner speaks, and she stops and starts no talk meanwhile', async () => {
      const { phone, screen } = await openPhone()
      const recording = giveRecognition()
      await expect.poll(() => screen()?.hears).toBe(true)
      const heard: string[] = []
      phone.on(phoneHeard, ({ body }) => void heard.push(body!.text))

      const answer = defineInvoke(phone, phoneListen)({ id: 'recording' })
      void phone.emit(phoneVoiceBlock, { id: 'recording', data: block })
      void phone.emit(phoneVoiceBlock, { id: 'another', data: block })
      await expect.poll(() => heard).toEqual(['word'])
      expect(state.cancelTurn).toHaveBeenCalledWith({ sessionId: 'session-1', turnId: 'turn-1' })
      expect(useOwnerTypingStore().typingUntil).toBeGreaterThan(Date.now())

      void phone.emit(phoneVoiceBlock, { id: 'recording', data: block })
      void phone.emit(phoneVoiceSealed, { id: 'recording' })
      // No chat model cleans the text here, so it stays as the recognition wrote it.
      expect(await answer).toEqual({ text: 'word word' })
      expect(recording.samples).toEqual([1600, 1600])
      // The page sends the text as a message. The recording alone adds none.
      expect(state.submit).not.toHaveBeenCalled()
    })

    it('ends when the owner drops it, when a newer one starts, and when the phone leaves', async () => {
      const { phone, close } = await openPhone()
      const recording = giveRecognition()
      const listen = defineInvoke(phone, phoneListen)

      const dropped = listen({ id: 'first' })
      void phone.emit(phoneVoiceDropped, { id: 'first' })
      await expect(dropped).rejects.toThrow('dropped')

      const replaced = listen({ id: 'second' })
      // Nothing reaches a phone that left, so its call gets no answer.
      void listen({ id: 'third' })
      await expect(replaced).rejects.toThrow('newer recording')

      expect(recording.signal?.aborted).toBe(false)
      close()
      expect(recording.signal?.aborted).toBe(true)
    })

    it('needs a speech recognition on the PC', async () => {
      const { phone, screen } = await openPhone()
      await expect.poll(() => screen()?.hears).toBe(false)
      await expect(defineInvoke(phone, phoneListen)({ id: 'recording' })).rejects.toThrow('not set up')
      expect(state.cancelTurn).not.toHaveBeenCalled()
    })
  })

  it('refuses a message in another form, and puts her away when the phone calls her', async () => {
    const { phone, putAway } = await openPhone()

    await expect(defineInvoke(phone, phoneSendMessage)({ text: '  ' })).rejects.toThrow()
    expect(state.submit).not.toHaveBeenCalled()

    await defineInvoke(phone, phoneCallCharacter)()
    expect(putAway).toHaveBeenCalledOnce()
  })
})
