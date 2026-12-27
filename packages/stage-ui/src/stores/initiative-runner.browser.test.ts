import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import type { CapturedFrame } from '../libs/perception/frame-ring'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createSyncedPiniaPlugin } from 'pinia-plugin-synced'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

import { encodeFrame } from '../libs/perception/encode-frame'
import { useAutomaticResponseStore } from './automatic-response'
import { useInitiativeStore } from './initiative'
import { useInitiativeRunnerStore } from './initiative-runner'
import { usePerceptionStore } from './perception'

const state = vi.hoisted(() => ({
  commentary: false,
  screenTalk: false,
  setTarget: vi.fn<(app: string | undefined) => void>(),
  frames: [] as CapturedFrame[],
  notify: vi.fn<(sessionId: string, notice: { source: string }, turnId: string) => Promise<'spoke' | 'silent'>>(),
  cancel: vi.fn(async () => {}),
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
      smallTalkAt: () => undefined,
      commentaryAt: () => state.commentary ? { template: 'commentary', values: { app: 'Game' } } : undefined,
      screenTalkAt: () => state.screenTalk ? screenTalk : undefined,
    }),
  }
})
vi.mock('./perception-runner', () => ({
  usePerceptionRunnerStore: () => ({
    running: () => state.commentary,
    targetInView: () => state.commentary,
    excludedNow: () => false,
    foregroundApp: () => 'Game',
    activity: () => 0,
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
    state.setTarget.mockClear()
    state.frames = []
    state.notify.mockReset()
    state.notify.mockResolvedValue('silent')
    state.cancel.mockClear()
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
})
