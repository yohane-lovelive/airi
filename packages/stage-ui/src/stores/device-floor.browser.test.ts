import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { useAuthStore } from './auth'
import { useCompanionStore } from './companion'
import { useDeviceFloorStore } from './device-floor'

const { authedFetch } = vi.hoisted(() => ({
  authedFetch: vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(),
}))

// The server is the boundary. The fake answers the floor route.
vi.mock('../libs/auth-fetch', () => ({ authedFetch }))

function leaderRuntime(): Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'> {
  return {
    isLeader: () => true,
    onLeadershipChange: (listener) => {
      listener(true)
      return () => {}
    },
  }
}

function floorCalls(method: string) {
  return authedFetch.mock.calls.filter(([url, init]) => String(url).includes('/api/v1/device-floor') && init?.method === method)
}

/** Answers the floor route with `held`, and every other route with 404. */
function answerFloor(held: boolean | 'down') {
  authedFetch.mockImplementation(async (url) => {
    if (!String(url).includes('/api/v1/device-floor'))
      return new Response(null, { status: 404 })
    if (held === 'down')
      throw new TypeError('fetch failed')
    return Response.json({ holder: held ? 'this' : 'other-device', held, heartbeatAt: new Date().toISOString() })
  })
}

// The sync of the memories has its own tests. Here it only turns the feature on.
const sync = reactive({ active: false, lastSyncedAt: undefined as number | undefined })
vi.mock('./memory-sync', () => ({ useMemorySyncStore: () => sync }))

describe('device floor store', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    sync.active = false
    authedFetch.mockReset()
    answerFloor(true)
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.useRealTimers()
  })

  function signInWithMemorySync() {
    useAuthStore().user = { id: 'user-1', name: 'user-1', email: 'user-1@example.test', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }
    sync.active = true
  }

  it('holds the floor without asking while the memory sync is off', async () => {
    const floor = useDeviceFloorStore()
    floor.initialize(leaderRuntime())
    await floor.heartbeat()

    expect(floor.holdsFloor).toBe(true)
    expect(floorCalls('PUT')).toEqual([])
  })

  it('stays quiet while another device holds the floor, and speaks again after 30 seconds without an answer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    signInWithMemorySync()
    answerFloor(false)
    const floor = useDeviceFloorStore()
    floor.initialize(leaderRuntime())
    await floor.heartbeat()

    expect(floor.holdsFloor).toBe(false)
    expect(JSON.parse(String(floorCalls('PUT').at(-1)![1]?.body))).toEqual({ deviceId: floor.deviceId, presence: 'shown' })

    answerFloor('down')
    vi.setSystemTime(Date.now() + 29_000)
    await floor.heartbeat()
    expect(floor.holdsFloor).toBe(false)

    vi.setSystemTime(Date.now() + 1_000)
    await floor.heartbeat()
    expect(floor.holdsFloor).toBe(true)
  })

  it('waits for the first answer, because another device can hold the floor', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    signInWithMemorySync()
    answerFloor('down')
    const floor = useDeviceFloorStore()
    floor.initialize(leaderRuntime())
    await floor.heartbeat()
    expect(floor.holdsFloor).toBe(false)

    vi.setSystemTime(Date.now() + 30_000)
    await floor.heartbeat()
    expect(floor.holdsFloor).toBe(true)
  })

  it('tells the server at once where the character is, and whether the owner is near while she is put away', async () => {
    signInWithMemorySync()
    const companion = useCompanionStore()
    const floor = useDeviceFloorStore()
    let idleMs = 60_000
    floor.initialize(leaderRuntime(), { idleMs: async () => idleMs })
    const told = () => floorCalls('PUT').map(([, init]) => JSON.parse(String(init?.body)).presence)
    await vi.waitFor(() => expect(told().at(-1)).toBe('shown'))

    companion.shown = false
    await vi.waitFor(() => expect(told().at(-1)).toBe('near'))
    companion.remote = {}
    await vi.waitFor(() => expect(told().at(-1)).toBe('phone'))
    idleMs = 11 * 60_000
    companion.remote = undefined
    await vi.waitFor(() => expect(told().at(-1)).toBe('away'))
  })

  it('asks again soon while the device before it still has time to stop', async () => {
    signInWithMemorySync()
    const floor = useDeviceFloorStore()
    authedFetch.mockImplementation(async () => Response.json({ holder: floor.deviceId, held: false, heartbeatAt: new Date().toISOString() }))
    floor.initialize(leaderRuntime())
    await vi.waitFor(() => expect(floorCalls('PUT').length).toBeGreaterThan(0))
    expect(floor.holdsFloor).toBe(false)

    answerFloor(true)
    await vi.waitFor(() => expect(floor.holdsFloor).toBe(true), { timeout: 4_000 })
  })

  it('gives the floor up when the page closes, after the synced runtime has ended', async () => {
    signInWithMemorySync()
    // `setupSynced` ends the runtime on `pagehide` before the stores hear the event, so `isLeader()` then answers false.
    let ended = false
    window.addEventListener('pagehide', () => {
      ended = true
    }, { once: true })
    const floor = useDeviceFloorStore()
    floor.initialize({ ...leaderRuntime(), isLeader: () => !ended })
    await floor.heartbeat()
    expect(floor.holdsFloor).toBe(true)

    window.dispatchEvent(new Event('pagehide'))

    const [[url, init]] = floorCalls('DELETE')
    expect(String(url)).toMatch(new RegExp(`/api/v1/device-floor/${floor.deviceId}$`))
    expect(init?.keepalive).toBe(true)
  })
})
