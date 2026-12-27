import type { createContext } from '@moeru/eventa'
import type { ChatHistoryItem } from '@proj-airi/stage-ui/types/chat'

import type { PhoneChatLine, PhonePresence, PhoneScreen } from '../../shared/phone/live'

import { defineInvoke, defineInvokeHandler } from '@moeru/eventa'
import { useCompanionStore } from '@proj-airi/stage-ui/stores/companion'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'

import { electronCompanionPutAway } from '../../shared/eventa/companion'
import { phoneLineAttach, phoneLineClosed, phoneLineOpened, phoneLineReceived, phoneLineSend } from '../../shared/eventa/phone'
import { hostApprovalDecide, hostApprovalList } from '../../shared/eventa/terminal-approval'
import { phoneCallCharacter, phoneChatChanged, phoneDecideApproval, phonePresence, phoneScreenChanged, phoneSendMessage } from '../../shared/phone/live'
import { initializePhoneHost } from './index'
import { createLineContext } from './socket'

/** The type arguments make the context invocable, so `defineInvokeHandler` accepts it. */
type MemoryContext = ReturnType<typeof createContext<unknown, { raw?: unknown }>>

const state = vi.hoisted(() => ({
  submit: vi.fn(async (_request: { messageId: string, text: string }) => {}),
  cancelTurn: vi.fn(async () => {}),
  messages: [] as unknown[],
}))

// The chat store owns the model call, and the session store owns the database. Both are the boundary here.
vi.mock('@proj-airi/stage-ui/stores/chat', () => ({
  useChatStore: () => ({ submit: state.submit, cancelTurn: state.cancelTurn, activeTurns: [{ sessionId: 'session-1', turnId: 'turn-1' }], activeChatReady: true, activeChatArchived: false, sending: false }),
}))
vi.mock('@proj-airi/stage-ui/stores/chat/session-store', () => ({
  useChatSessionStore: () => ({ activeSessionId: 'session-1', messages: state.messages }),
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

  it('refuses a message in another form, and puts her away when the phone calls her', async () => {
    const { phone, putAway } = await openPhone()

    await expect(defineInvoke(phone, phoneSendMessage)({ text: '  ' })).rejects.toThrow()
    expect(state.submit).not.toHaveBeenCalled()

    await defineInvoke(phone, phoneCallCharacter)()
    expect(putAway).toHaveBeenCalledOnce()
  })
})
