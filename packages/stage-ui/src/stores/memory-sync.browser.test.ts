import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { useMemorySyncStore } from './memory-sync'

const state = vi.hoisted(() => ({ memory: { syncActive: false, lastSyncedAt: undefined as number | undefined }, cloud: false }))

vi.mock('./memory', () => ({ useMemoryStore: () => state.memory }))
vi.mock('../libs/server', async importOriginal => ({ ...await importOriginal<typeof import('../libs/server')>(), hasCloud: () => state.cloud }))

describe('memory sync store', () => {
  beforeEach(() => {
    state.memory = reactive({ syncActive: false, lastSyncedAt: undefined })
    state.cloud = false
    setActivePinia(createPinia())
  })

  it('follows the sync of the memory store on a self-hosted server', () => {
    const store = useMemorySyncStore()
    expect(store.active).toBe(false)

    state.memory.syncActive = true
    state.memory.lastSyncedAt = 5

    expect(store.active).toBe(true)
    expect(store.lastSyncedAt).toBe(5)
  })

  // The hosted server syncs the memories, but it has no search by meaning, device floor, or autonomy records.
  it('stays off on the hosted server', () => {
    state.cloud = true
    state.memory.syncActive = true

    expect(useMemorySyncStore().active).toBe(false)
  })
})
