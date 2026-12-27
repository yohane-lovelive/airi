import type { AnalyserWorkletParameters, BeatSyncSpectrumScale } from '@proj-airi/stage-shared/beat-sync'

import { DEFAULT_BEAT_SYNC_PARAMETERS } from '@proj-airi/stage-shared/beat-sync'
import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'

// The settings that this module reads and writes.
defineDeviceSetting('beat-sync', 'parameters')
defineDeviceSetting('beat-sync', 'spectrum-scale')
defineDeviceSetting('beat-sync', 'follow-music')

export const useSettingsBeatSync = defineStore('settings-beat-sync', () => {
  const parameters = useDeviceSetting<AnalyserWorkletParameters>(
    'beat-sync.parameters',
    { ...DEFAULT_BEAT_SYNC_PARAMETERS },
  )
  const spectrumScale = useDeviceSetting<BeatSyncSpectrumScale>(
    'beat-sync.spectrum-scale',
    'logarithm',
  )

  /**
   * The desktop app listens to the sound of the PC from its start, so the character moves to the music that plays.
   * It is off by default, because it captures the sound of the device. The sound stays in the app.
   */
  const followMusic = useDeviceSetting<boolean>('beat-sync.follow-music', false)

  function resetState() {
    parameters.reset()
    spectrumScale.reset()
    followMusic.reset()
  }

  return {
    parameters,
    spectrumScale,
    followMusic,
    resetState,
  }
})
