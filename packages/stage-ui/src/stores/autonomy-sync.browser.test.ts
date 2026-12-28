import type { SyncedPiniaRuntime } from 'pinia-plugin-synced'

import type { SynchronizeOptions } from '../libs/document-sync'

import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { prefixStorage } from 'unstorage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { storage } from '../database/storage'
import { useAuthStore } from './auth'
import { useAutonomySyncStore } from './autonomy-sync'
import { useDiaryStore } from './diary'
import { useIntentionsStore } from './intentions'
import { useMissionsStore } from './missions'
import { useMoodStore } from './mood'

const { synchronize } = vi.hoisted(() => ({
  synchronize: vi.fn(async (_options: SynchronizeOptions) => ({ state: { documents: {} }, refused: [] as string[] })),
}))

// The server exchange is the boundary. The fake reads and writes the local side as the real run does.
vi.mock('../libs/document-sync', async importOriginal => ({
  ...await importOriginal<typeof import('../libs/document-sync')>(),
  synchronize,
}))

const stores = [
  prefixStorage(storage, 'missions'),
  prefixStorage(storage, 'intentions'),
]

function leaderRuntime(): Pick<SyncedPiniaRuntime, 'isLeader' | 'onLeadershipChange'> {
  return {
    isLeader: () => true,
    onLeadershipChange(listener) {
      listener(true)
      return () => {}
    },
  }
}

// The sync of the memories has its own tests. Here it only turns the feature on.
const sync = reactive({ active: false, lastSyncedAt: undefined as number | undefined })
vi.mock('./memory-sync', () => ({ useMemorySyncStore: () => sync }))

describe('autonomy sync store', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(async () => {
    sync.active = false
    await Promise.all(stores.map(store => store.clear()))
    synchronize.mockClear()
    pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore().user = { id: 'user-1', name: 'user-1', email: 'user-1@example.test', emailVerified: true, createdAt: new Date(), updatedAt: new Date() }
  })

  afterEach(async () => {
    disposePinia(pinia)
    await Promise.all(stores.map(store => store.clear()))
  })

  it('sends reminders and intentions but not small talk, and applies a remote intention', async () => {
    const missions = useMissionsStore()
    const intentions = useIntentionsStore()
    const reminder = await missions.addReminder({ text: 'medicine time', start: { kind: 'after', minutes: 60 }, repeat: { kind: 'once' } }, 'session-1')
    await missions.addSmallTalk({ minutes: 30 }, 'session-1')
    const intention = await intentions.add({ text: 'Ask about the trip', hours: 24 })
    if (!reminder.ok || !intention.ok)
      throw new Error('The test records were refused')
    const remote = { id: 'remote', text: 'Ask about the cat', createdAt: Date.now(), expiresAt: Date.now() + 60_000 }
    synchronize.mockImplementationOnce(async (options) => {
      expect(Object.keys(options.readLocal()).sort()).toEqual([intention.intention.id, reminder.mission.id].sort())
      await options.applyLocal({ upserts: { remote: { kind: 'intention', record: remote } }, removals: [], conflictCopies: [] })
      return { state: { documents: {} }, refused: [] }
    })
    sync.active = true

    useAutonomySyncStore().initialize(leaderRuntime())

    await vi.waitFor(() => expect(intentions.intentions.map(item => item.id)).toContain('remote'))
    expect(synchronize).toHaveBeenCalledTimes(1)
  })

  it('sends the mood and the diary after they change, and applies those of another device', async () => {
    const mood = useMoodStore()
    const diary = useDiaryStore()
    sync.active = true
    useAutonomySyncStore().initialize(leaderRuntime())
    await vi.waitFor(() => expect(synchronize).toHaveBeenCalledTimes(1))

    const entry = { characterId: 'sync-card', day: '2026-12-27', text: '一緒に散歩した', writtenAt: 1 }
    const remote = { characterId: 'sync-card', day: '2026-12-28', text: '映画を見た', writtenAt: 2 }
    synchronize.mockImplementationOnce(async (options) => {
      expect(Object.keys(options.readLocal())).toEqual(expect.arrayContaining(['mood:sync-card', 'diary:2026-12-27:sync-card', 'diary-coverage:sync-card']))
      await options.applyLocal({
        upserts: {
          'mood:sync-card': { kind: 'mood', record: { characterId: 'sync-card', feeling: 0.9, temper: 0.5, at: Date.now() } },
          'diary:2026-12-28:sync-card': { kind: 'diary-entry', record: remote },
        },
        removals: ['diary:2026-12-27:sync-card'],
        conflictCopies: [],
      })
      return { state: { documents: {} }, refused: [] }
    })
    mood.feel('sync-card', { type: 'owner-message' })
    diary.save(entry, 1)

    await vi.waitFor(() => expect(diary.entries.filter(({ characterId }) => characterId === 'sync-card')).toEqual([remote]), { timeout: 5_000 })
    expect(mood.moodOf('sync-card').feeling).toBeGreaterThan(0.8)
  })

  // A device that starts can still have a reminder that another device delivered. It waits for the account first.
  it('trusts its records only after a run ended, also when the server is down', async () => {
    const store = useAutonomySyncStore()
    expect(store.checked).toBe(true)

    let fail: (() => void) | undefined
    synchronize.mockImplementationOnce(() => new Promise((_, reject) => fail = () => reject(new Error('fetch failed'))))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    sync.active = true
    store.initialize(leaderRuntime())
    await vi.waitFor(() => expect(fail).toBeDefined())
    expect(store.checked).toBe(false)

    fail!()
    await vi.waitFor(() => expect(store.checked).toBe(true))
  })
})
