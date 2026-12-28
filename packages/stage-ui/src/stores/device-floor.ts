import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import type { OwnerPresenceSource } from '../libs/initiative/presence'

import { errorMessageFrom } from '@moeru/std'
import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { boolean, object, parse, string } from 'valibot'
import { computed, onScopeDispose, ref, watch } from 'vue'

import { authedFetch } from '../libs/auth-fetch'
import { deviceId } from '../libs/device-id'
import { OWNER_PRESENCE_LIMITS } from '../libs/initiative/presence'
import { SERVER_URL } from '../libs/server'
import { Ticker } from '../workers/ticker'
import { useCompanionStore } from './companion'
import { useMemorySyncStore } from './memory-sync'

const FLOOR_PATH = '/api/v1/device-floor'
/** Three heartbeats fit in the takeover time of the server. */
const HEARTBEAT_MS = 10_000
/** A device that takes the floor asks this often until the device before it had time to stop. */
const HANDOVER_CHECK_MS = 2_000
/**
 * Without an answer of the server for this time, the device acts as the holder. The owner uses one device at a time,
 * so a server that is down must not keep the character quiet. It is the takeover time of the server.
 */
const ANSWER_HOLD_MS = 30_000

const FloorAnswerSchema = object({ holder: string(), held: boolean(), heartbeatAt: string() })

function floorUrl(path = '') {
  const url = new URL(SERVER_URL)
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${FLOOR_PATH}${path}`
  return url
}

/**
 * Where the character is on this device. The server gives the floor to the device with the highest place, in this order:
 * `shown` on its screen, on a `phone` that it serves, put away while the owner is `near`, and `away`.
 */
type DevicePresence = 'shown' | 'phone' | 'near' | 'away'

/** The last answer of the server, for the runners and the inspector of every window. */
export interface DeviceFloorAnswer {
  holder: string
  held: boolean
  at: number
}

/**
 * Tells whether this device holds the floor: only that device runs autonomous speech and the watch.
 *
 * - Without the memory sync, the floor is not in use, so every device holds it, as before.
 * - With it, the renderer leader tells every 10 seconds, and at each change, where the character is. The server answers
 *   which device holds the floor. The leader gives the floor up when the page closes.
 * - Until the first answer, the device waits. Another device can hold the floor, and it can have told a due reminder.
 * - Without an answer for 30 seconds, the device holds the floor, so a server outage does not silence it.
 *
 * Use when:
 * - A runner on the leader checks `holdsFloor` before an autonomous turn or a watch check.
 */
export const useDeviceFloorStore = defineStore('device-floor', () => {
  const memorySync = useMemorySyncStore()
  const companion = useCompanionStore()
  const answer = ref<DeviceFloorAnswer>()
  const now = ref(Date.now())
  /** When this device began to wait for the first answer. */
  const askedAt = ref(Date.now())
  const id = deviceId()

  const holdsFloor = computed(() => {
    if (!memorySync.active)
      return true
    const last = answer.value
    return last?.held || now.value - (last?.at ?? askedAt.value) >= ANSWER_HOLD_MS
  })

  let leadership: Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'> | undefined
  /** The last leadership that the runtime reported. It outlives the runtime, which ends first on `pagehide`. */
  let leading = false
  let ownerPresence: Pick<OwnerPresenceSource, 'idleMs'> | undefined
  const ticker = new Ticker(HEARTBEAT_MS, () => void heartbeat())
  const handover = new Ticker(HANDOVER_CHECK_MS, () => void heartbeat())

  async function presence(): Promise<DevicePresence> {
    if (companion.shown)
      return 'shown'
    if (companion.onRemote)
      return 'phone'
    // A device that cannot read the idle time counts as one that nobody uses.
    const idleMs = await ownerPresence?.idleMs().catch(() => undefined)
    return idleMs !== undefined && idleMs < OWNER_PRESENCE_LIMITS.awayAfterMs ? 'near' : 'away'
  }

  async function heartbeat() {
    now.value = Date.now()
    if (!leadership?.isLeader() || !memorySync.active)
      return
    try {
      const response = await authedFetch(floorUrl(), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: id, presence: await presence() }),
        signal: AbortSignal.timeout(HEARTBEAT_MS),
      })
      if (!response.ok)
        throw new Error(`Device floor answered ${response.status}`)
      const parsed = parse(FloorAnswerSchema, await response.json())
      answer.value = { holder: parsed.holder, held: parsed.held, at: Date.now() }
      if (parsed.holder === id && !parsed.held)
        handover.start()
      else
        handover.stop()
    }
    catch (error) {
      console.warn('[device-floor] Heartbeat failed:', errorMessageFrom(error))
    }
  }

  /**
   * Gives the floor up, so the next device takes it at once. The request outlives the page.
   *
   * The synced runtime ends on `pagehide` before this listener runs, so `isLeader()` already answers false here. The
   * store keeps the last leadership that the runtime reported instead.
   */
  function release() {
    if (!leading || !memorySync.active || !answer.value?.held)
      return
    void authedFetch(floorUrl(`/${id}`), { method: 'DELETE', keepalive: true }).catch(() => {})
  }

  useEventListener(window, 'pagehide', release)
  watch(() => memorySync.active, (active) => {
    answer.value = undefined
    askedAt.value = now.value = Date.now()
    if (active)
      void heartbeat()
  })
  // The floor follows the character at once, not only with the next tick.
  watch([() => companion.shown, () => companion.onRemote], () => void heartbeat())

  let stopLeadershipListener: (() => void) | undefined

  /**
   * Starts the heartbeat while this renderer leads. Later calls do nothing.
   *
   * @param syncedPinia Tells whether this renderer leads.
   * @param owner Tells whether the owner uses this device while the character is put away.
   */
  function initialize(syncedPinia: Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'>, owner?: Pick<OwnerPresenceSource, 'idleMs'>) {
    if (leadership)
      return
    leadership = syncedPinia
    ownerPresence = owner
    stopLeadershipListener = syncedPinia.onLeadershipChange((isLeader) => {
      leading = isLeader
      if (isLeader) {
        ticker.start()
        void heartbeat()
      }
      else {
        ticker.stop()
        handover.stop()
      }
    })
  }

  function dispose() {
    stopLeadershipListener?.()
    stopLeadershipListener = undefined
    ticker.stop()
    handover.stop()
    leadership = undefined
    leading = false
  }

  onScopeDispose(dispose)

  return {
    deviceId: id,
    answer,
    holdsFloor,
    initialize,
    dispose,
    heartbeat,
  }
}, {
  // The leader sends the heartbeat. The other windows read its answer, for example the inspector.
  synced: {
    state: true,
  },
})
