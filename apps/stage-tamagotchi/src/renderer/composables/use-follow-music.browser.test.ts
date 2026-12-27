import { defineInvokeHandler } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/broadcast-channel'
import { beatSyncToggleInvokeEventa, beatSyncUpdateParametersInvokeEventa, DEFAULT_BEAT_SYNC_PARAMETERS } from '@proj-airi/stage-shared/beat-sync'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useFollowMusic } from './use-follow-music'

describe('useFollowMusic', () => {
  // The desktop windows talk over a broadcast channel. A second channel of the same name stands for the other window.
  const toggles: boolean[] = []
  const updates: unknown[] = []

  beforeAll(() => {
    vi.stubEnv('RUNTIME_ENVIRONMENT', 'electron')
    vi.stubGlobal('electron', { ipcRenderer: {} })
    const beatSyncWindow = createContext(new BroadcastChannel('airi::beat-sync')).context
    defineInvokeHandler(beatSyncWindow, beatSyncToggleInvokeEventa, async enabled => void toggles.push(enabled))
    defineInvokeHandler(beatSyncWindow, beatSyncUpdateParametersInvokeEventa, async parameters => void updates.push(parameters))
  })

  afterAll(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('leaves Beat Sync alone while the setting is off, and follows the setting afterwards', async () => {
    const enabled = ref(false)
    const scope = effectScope()
    scope.run(() => useFollowMusic({ enabled, parameters: { ...DEFAULT_BEAT_SYNC_PARAMETERS, sensitivity: 0.3 } }))
    await nextTick()
    expect(toggles).toEqual([])

    enabled.value = true
    await expect.poll(() => updates).toEqual([expect.objectContaining({ sensitivity: 0.3 })])
    enabled.value = false
    await expect.poll(() => toggles).toEqual([true, false])
    scope.stop()
  })
})
