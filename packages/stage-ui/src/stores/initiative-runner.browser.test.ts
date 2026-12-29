import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import type { CapturedFrame } from '../libs/perception/frame-ring'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createSyncedPiniaPlugin } from 'pinia-plugin-synced'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

import { encodeFrame } from '../libs/perception/encode-frame'
import { useAutomaticResponseStore } from './automatic-response'
import { useCompanionStore } from './companion'
import { useInitiativeStore } from './initiative'
import { useInitiativeRunnerStore } from './initiative-runner'
import { useOwnerTypingStore } from './owner-typing'
import { usePerceptionStore } from './perception'

const state = vi.hoisted(() => ({
  commentary: false,
  screenTalk: false,
  solo: false,
  activity: 0,
  setTarget: vi.fn<(app: string | undefined) => void>(),
  frames: [] as CapturedFrame[],
  notify: vi.fn<(sessionId: string, notice: { source: string, text: string }, turnId: string) => Promise<'spoke' | 'silent'>>(),
  cancel: vi.fn(async () => {}),
  endForeground: vi.fn(async () => true),
  decide: vi.fn(async () => ({ probabilities: {} })),
  sessionMessages: vi.fn<() => never[]>(() => []),
}))

// The chat store owns the model call, and the decision model is a second remote model. Both are the boundary here.
vi.mock('./chat', () => ({
  useChatStore: () => ({ deliverNotice: state.notify, cancelTurn: state.cancel, personaOf: () => 'airi', sending: false, activeTurns: [], pendingQueuedSendCount: 0 }),
}))
vi.mock('./decision-model', () => ({ useDecisionModelStore: () => ({ configured: true, decide: state.decide }) }))
vi.mock('./chat/session-store', async () => {
  const { ref } = await import('vue')
  return { useChatSessionStore: () => ({ activeSessionId: ref('session-1'), getSessionMessages: state.sessionMessages, getSessionMessagesIfLoaded: () => [] }) }
})
vi.mock('./missions', () => {
  const screenTalk = { id: 'talk', template: 'screen-talk', status: 'running', values: { app: 'Game', minutes: 60, endsAt: Number.MAX_SAFE_INTEGER } }
  return {
    useMissionsStore: () => ({
      enabled: true,
      get active() {
        return state.screenTalk ? [screenTalk] : []
      },
      missions: [],
      smallTalkAt: () => state.solo ? { id: 'solo', template: 'small-talk', values: { solo: true, minutes: 60, endsAt: Number.MAX_SAFE_INTEGER } } : undefined,
      commentaryAt: () => state.commentary ? { template: 'commentary', values: { app: 'Game' } } : undefined,
      screenTalkAt: () => state.screenTalk ? screenTalk : undefined,
      endForeground: state.endForeground,
    }),
  }
})
vi.mock('./perception-runner', () => ({
  usePerceptionRunnerStore: () => ({
    running: () => state.commentary || state.activity > 0,
    targetInView: () => state.commentary,
    excludedNow: () => false,
    foregroundApp: () => 'Game',
    activity: () => state.activity,
    frames: () => state.frames,
    events: () => [],
    onEvents: () => () => {},
    onTargetClosed: () => () => {},
    setTarget: state.setTarget,
    recordRequestStart: () => {},
    recordOwnerMessage: () => {},
  }),
}))
vi.mock('./timeline', () => ({ useTimelineStore: () => ({ timelineOf: () => ({ notes: [] }), load: async () => ({ notes: [] }), addNotes: async () => {} }) }))
vi.mock('./memory-recall', () => ({ useMemoryRecallStore: () => ({ embedTexts: async () => [], recall: async () => ({ entries: [] }) }) }))
vi.mock('./memory-sync', () => ({ useMemorySyncStore: () => ({ active: false }) }))
vi.mock('./device-floor', () => ({ useDeviceFloorStore: () => ({ holdsFloor: true }) }))
vi.mock('./modules/web-search', () => ({ useWebSearchStore: () => ({ configured: false }) }))
vi.mock('./voice', () => ({ useVoiceStore: () => ({ state: undefined }) }))
vi.mock('./voice-messages', () => ({ useVoiceMessagesStore: () => ({ isRecording: false }) }))
vi.mock('./speech-output-control', () => ({ useSpeechOutputControlStore: () => ({ activeTurns: [] }) }))
vi.mock('./ai/chat-llm/llm', () => ({ useLLM: () => ({ lastChatRequestStart: undefined }) }))

/** Longer than one tick of the policy, and than one look of the screen. */
const SEVERAL_TICKS_MS = 2_600

function wait(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function frame(color: string): Promise<CapturedFrame> {
  const canvas = new OffscreenCanvas(64, 36)
  const context = canvas.getContext('2d')!
  context.fillStyle = color
  context.fillRect(0, 0, 64, 36)
  return encodeFrame(await createImageBitmap(canvas), Date.now())
}

describe('useInitiativeRunnerStore with the switch for automatic responses', () => {
  let pinia: ReturnType<typeof createPinia>
  let runtime: SyncedPiniaRuntime

  beforeEach(async () => {
    state.commentary = false
    state.screenTalk = false
    state.solo = false
    state.activity = 0
    state.setTarget.mockClear()
    state.frames = []
    state.notify.mockReset()
    state.notify.mockResolvedValue('silent')
    state.cancel.mockClear()
    state.endForeground.mockClear()
    state.decide.mockClear()
    state.sessionMessages.mockReset()
    state.sessionMessages.mockReturnValue([])
    pinia = createPinia()
    runtime = createSyncedPiniaPlugin({ callTimeout: 1000, leadership: 'leader-only', namespace: `initiative:${crypto.randomUUID()}` })
    pinia.use(runtime.plugin)
    createApp({}).use(pinia)
    setActivePinia(pinia)
    await vi.waitFor(() => expect(runtime.isLeader()).toBe(true))
    useInitiativeStore().enabled = true
  })

  afterEach(() => {
    useInitiativeRunnerStore().dispose()
    runtime.dispose()
    disposePinia(pinia)
  })

  // An empty conversation gets a greeting at the first tick, so a turn needs no long wait for the drive.
  it('starts no turn while the switch is off, and starts again when it goes on', async () => {
    const automaticResponse = useAutomaticResponseStore()
    automaticResponse.enabled = false
    useInitiativeRunnerStore().initialize(runtime)

    await wait(SEVERAL_TICKS_MS)
    expect(state.notify).not.toHaveBeenCalled()

    automaticResponse.enabled = true
    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)
  })

  it('cancels the turn in flight when the switch goes off', async () => {
    state.notify.mockReturnValue(new Promise(() => {}))
    useInitiativeRunnerStore().initialize(runtime)
    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)

    useAutomaticResponseStore().enabled = false
    await nextTick()

    expect(state.cancel).toHaveBeenCalledWith({ sessionId: 'session-1', turnId: state.notify.mock.calls[0][2] })
  })

  // The daily limit protects the owner's cost, so a press of the button must not fill it again.
  it('starts no turn while the character is put away, and talks again when she is back', async () => {
    const companion = useCompanionStore()
    companion.shown = false
    useInitiativeRunnerStore().initialize(runtime)

    await wait(SEVERAL_TICKS_MS)
    expect(state.notify).not.toHaveBeenCalled()

    companion.shown = true
    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)
  })

  it('cancels the turn in flight and ends the commentary when the owner puts the character away', async () => {
    state.notify.mockImplementation(() => new Promise(() => {}))
    useInitiativeRunnerStore().initialize(runtime)
    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)

    useCompanionStore().shown = false

    await expect.poll(() => state.cancel.mock.calls.length).toBe(1)
    expect(state.endForeground).toHaveBeenCalledWith('owner')
  })

  it('talks on the phone while she is put away on the computer', async () => {
    const companion = useCompanionStore()
    companion.remote = {}
    companion.shown = false
    useInitiativeRunnerStore().initialize(runtime)

    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)
  })

  it('goes silent when the phone closes the page while she is put away', async () => {
    state.notify.mockImplementation(() => new Promise(() => {}))
    const companion = useCompanionStore()
    companion.remote = {}
    companion.shown = false
    useInitiativeRunnerStore().initialize(runtime)
    await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)

    companion.remote = undefined

    await expect.poll(() => state.cancel.mock.calls.length).toBe(1)
  })

  it('goes on with small talk when the phone is back soon, and ends it when the phone stays away', async () => {
    state.solo = true
    const companion = useCompanionStore()
    companion.remote = {}
    companion.shown = false
    useInitiativeRunnerStore().initialize(runtime)
    await nextTick()
    state.endForeground.mockClear()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      companion.remote = undefined
      await nextTick()
      vi.advanceTimersByTime(30_000)
      companion.remote = {}
      await nextTick()
      vi.advanceTimersByTime(120_000)
      expect(state.endForeground).not.toHaveBeenCalled()

      companion.remote = undefined
      await nextTick()
      vi.advanceTimersByTime(60_000)
      expect(state.endForeground).toHaveBeenCalledWith('owner')
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('keeps the count of the turns of today across a pause', async () => {
    const runner = useInitiativeRunnerStore()
    const automaticResponse = useAutomaticResponseStore()
    runner.initialize(runtime)
    await expect.poll(() => runner.state?.budget.turns, { timeout: 5_000 }).toBe(1)

    automaticResponse.enabled = false
    await wait(SEVERAL_TICKS_MS)
    expect(runner.state).toBeUndefined()

    automaticResponse.enabled = true
    await expect.poll(() => runner.state?.budget.turns, { timeout: 5_000 }).toBe(1)
  })

  // The policy starts no other turn until the pending one ends. An error before the model call left the turn pending, so
  // the character stayed silent until the next app start.
  it('starts a later turn after the preparation of a turn fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    try {
      state.sessionMessages.mockImplementationOnce(() => {
        throw new Error('The stored messages are broken')
      })
      const runner = useInitiativeRunnerStore()
      runner.initialize(runtime)
      await expect.poll(() => runner.state?.budget.turns, { timeout: 5_000 }).toBe(1)
      expect(state.notify).not.toHaveBeenCalled()

      vi.setSystemTime(new Date(2026, 11, 26, 14))
      await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)
      expect(runner.state?.budget.turns).toBe(2)
    }
    finally {
      vi.useRealTimers()
    }
  })

  // ROOT CAUSE:
  // Solo talk took its topics from the last lines and a few memories. In a live check, 15 lines had two topics.
  it('gives solo talk a topic for a few lines, and then another one', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    try {
      state.solo = true
      state.notify.mockResolvedValue('spoke')
      useInitiativeRunnerStore().initialize(runtime)
      const spoken = () => state.notify.mock.calls.map(([, notice]) => notice.text).filter(text => text.includes('Mode: solo talk'))
      // The first turn is a greeting. Each later turn needs its pause, so the clock moves on.
      for (let count = 1; spoken().length < 4 && count < 12; count++) {
        await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(count)
        vi.setSystemTime(Date.now() + 5 * 60_000)
      }

      const topics = spoken().flatMap(text => text.match(/- Start a new topic with this line: (.+?)\. This is a note/)?.[1] ?? [])
      expect(spoken()[0]).toContain('- Start a new topic with this line:')
      expect(spoken()[1]).not.toContain('- Start a new topic with this line:')
      expect(topics.length).toBeGreaterThanOrEqual(2)
      expect(new Set(topics).size).toBe(topics.length)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('holds idle talk while the owner types, and while the owner is away', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    try {
      let idleMs = 0
      const runner = useInitiativeRunnerStore()
      useInitiativeStore().greetingEnabled = false
      runner.initialize(runtime, { idleMs: async () => idleMs })
      await expect.poll(() => runner.state, { timeout: 5_000 }).toBeDefined()
      // The clock jumps, so the last reading of the input is old. The typing in the chat holds the turn until the next one.
      const typing = useOwnerTypingStore()
      typing.typingUntil = Date.now() + 2 * 60 * 60_000
      vi.setSystemTime(Date.now() + 60 * 60_000)
      await wait(SEVERAL_TICKS_MS)
      typing.clear()
      await expect.poll(() => runner.state?.busySince, { timeout: 5_000 }).toBeDefined()
      expect(state.notify).not.toHaveBeenCalled()

      // The owner left 20 minutes ago, so the line that waited is dropped.
      idleMs = 20 * 60_000
      await expect.poll(() => runner.state?.busySince, { timeout: 5_000 }).toBeUndefined()
      await wait(SEVERAL_TICKS_MS)
      expect(state.notify).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })

  // An owner who watches a film gives no input for a long time, and still hears her.
  it('does not take an owner who watches a video as away', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    try {
      state.activity = 0.6
      const runner = useInitiativeRunnerStore()
      useInitiativeStore().greetingEnabled = false
      runner.initialize(runtime, { idleMs: async () => 20 * 60_000 })
      await expect.poll(() => runner.state, { timeout: 5_000 }).toBeDefined()
      await wait(SEVERAL_TICKS_MS)
      vi.setSystemTime(Date.now() + 2 * 60 * 60_000)

      await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBe(1)
      expect(state.notify.mock.calls[0][1].text).toContain('Length: one short sentence.')
    }
    finally {
      vi.useRealTimers()
    }
  })

  // Screen talk sees the window of its app the way a commentary does, so the capture takes that window.
  it('captures the window of the app of a screen talk', () => {
    state.screenTalk = true
    useInitiativeRunnerStore()

    expect(state.setTarget).toHaveBeenLastCalledWith('Game')
  })

  // The decision model looks at the screen for the cast of a commentary. Screen talk has no cast, so it pays for no looks.
  it('asks the decision model nothing during a screen talk', async () => {
    state.screenTalk = true
    usePerceptionStore().enabled = true
    const feed = setInterval(async () => {
      state.frames = [await frame('#204060')]
    }, 500)
    try {
      useInitiativeRunnerStore().initialize(runtime)
      await wait(2 * SEVERAL_TICKS_MS)
      expect(state.decide).not.toHaveBeenCalled()
    }
    finally {
      clearInterval(feed)
    }
  })

  it('asks the decision model about the screen only while the switch is on', async () => {
    state.commentary = true
    usePerceptionStore().enabled = true
    const automaticResponse = useAutomaticResponseStore()
    automaticResponse.enabled = false
    const feed = setInterval(async () => {
      state.frames = [await frame('#204060')]
    }, 500)
    try {
      useInitiativeRunnerStore().initialize(runtime)
      await wait(2 * SEVERAL_TICKS_MS)
      expect(state.decide).not.toHaveBeenCalled()

      automaticResponse.enabled = true
      await expect.poll(() => state.decide.mock.calls.length, { timeout: 10_000 }).toBeGreaterThan(0)
    }
    finally {
      clearInterval(feed)
    }
  })

  // ROOT CAUSE:
  // Each line of a commentary could pick what it talks about, so most lines were about the same players.
  it('gives each line of a commentary another place to look at', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    const feed = setInterval(async () => {
      state.frames = [await frame('#204060')]
    }, 200)
    try {
      state.commentary = true
      state.frames = [await frame('#204060')]
      state.notify.mockResolvedValue('spoke')
      usePerceptionStore().enabled = true
      useInitiativeRunnerStore().initialize(runtime)
      const looks = () => state.notify.mock.calls.flatMap(([, notice]) => notice.text.match(/- Look at this for the line: (.+?)\. If/)?.[1] ?? [])
      for (let count = 1; looks().length < 3 && count < 10; count++) {
        await expect.poll(() => state.notify.mock.calls.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(count)
        vi.setSystemTime(Date.now() + 5 * 60_000)
      }

      expect(looks().length).toBeGreaterThanOrEqual(3)
      expect(new Set(looks()).size).toBe(looks().length)
    }
    finally {
      clearInterval(feed)
      vi.useRealTimers()
    }
  })
})
