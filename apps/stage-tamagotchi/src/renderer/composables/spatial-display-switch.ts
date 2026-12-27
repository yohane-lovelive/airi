import type { StageOutput } from '@proj-airi/stage-shared/stage-sidecar'

import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useSettings } from '@proj-airi/stage-ui/stores/settings'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { electronGodotStageStop } from '../../shared/eventa'
import { useUnityStageSwitch } from './unity-stage'

/**
 * Moves the character between the spatial reality display and the place where she was before, for the main window.
 *
 * The place before is the window of the Unity stage with its output choice, or the stage of AIRI. This scope keeps it.
 * After a reload, or when Settings started the display, the way back is the stage of AIRI.
 *
 * A display that does not answer sends the character back, because the Unity stage shows a window in that case and the
 * owner did not ask for one.
 */
export function useSpatialDisplaySwitch() {
  const { t } = useI18n()
  const settingsStore = useSettings()
  const stopGodotStage = useElectronEventaInvoke(electronGodotStageStop)
  // One sidecar draws at a time.
  const unityStage = useUnityStageSwitch(async () => {
    if (settingsStore.stageModelRenderer === 'godot')
      await stopGodotStage()
  })
  const { active, errorMessage, output, outputFallback, toggle, waiting } = unityStage

  const switching = ref(false)
  let before: { active: boolean, output: StageOutput } | undefined

  /** Settings locks the output while the sidecar is active, so the choice is also the output of the sidecar. */
  const onDisplay = computed(() => active.value && output.value === 'spatial-reality-display')

  function showError(description: string | undefined) {
    toast.error(t('tamagotchi.stage.controls-island.spatial-display-error'), { description })
  }

  async function show() {
    before = { active: active.value, output: output.value }
    if (active.value)
      await toggle()
    if (active.value) {
      showError(errorMessage.value)
      return
    }

    output.value = 'spatial-reality-display'
    await toggle()
    if (active.value && !outputFallback.value)
      return

    showError(outputFallback.value ? t('tamagotchi.stage.controls-island.spatial-display-no-answer') : errorMessage.value)
    await goBack()
  }

  async function goBack() {
    if (active.value)
      await toggle()
    if (active.value) {
      showError(errorMessage.value)
      return
    }

    const place = before
    before = undefined
    if (!place)
      return

    output.value = place.output
    if (place.active)
      await toggle()
  }

  async function press() {
    if (switching.value)
      return

    switching.value = true
    try {
      await (onDisplay.value ? goBack() : show())
    }
    finally {
      switching.value = false
    }
  }

  // Settings can be closed, so the main window tells about a later failure, for example a model that Unity cannot load.
  watch(errorMessage, (message) => {
    if (message && onDisplay.value)
      showError(message)
  })

  return { onDisplay, press, switching, waiting }
}
