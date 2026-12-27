import type { AnalyserWorkletParameters } from '@proj-airi/stage-shared/beat-sync'
import type { MaybeRefOrGetter } from 'vue'

import { errorMessageFrom } from '@moeru/std'
import { toggleBeatSync, updateBeatSyncParameters } from '@proj-airi/stage-shared/beat-sync'
import { toRaw, toValue, watch } from 'vue'

/**
 * Keeps Beat Sync on while the owner lets the character follow the music of the PC. Without it, Beat Sync is off after
 * each start of the app.
 *
 * Call it in one window only. The hidden Beat Sync window exists before the main window, so it answers from the start.
 */
export function useFollowMusic(params: {
  enabled: MaybeRefOrGetter<boolean>
  parameters: MaybeRefOrGetter<AnalyserWorkletParameters>
}) {
  watch(() => toValue(params.enabled), async (enabled, before) => {
    // At the start, an owner who does not want it can still start Beat Sync in the settings.
    if (!enabled && !before)
      return
    try {
      await toggleBeatSync(enabled)
      if (enabled)
        await updateBeatSyncParameters({ ...toRaw(toValue(params.parameters)) })
    }
    catch (error) {
      console.warn('[follow-music] Beat Sync did not switch:', errorMessageFrom(error))
    }
  }, { immediate: true })
}
