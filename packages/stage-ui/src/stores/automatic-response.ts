import { useLocalStorageManualReset } from '@proj-airi/stage-shared/composables'
import { defineStore } from 'pinia'

/**
 * Whether the character may call a model without a request from the owner. The stage has one button for it, so the app
 * can stay open all day without a cost.
 *
 * Off stops autonomous speech, commentary, watch checks, replies to speech that the microphone hears, reactions to
 * touches and to other apps, and the background work on the memories and the timeline.
 *
 * Off does not stop what the owner asks for with one action: a typed message, a recorded message, dictation, or a
 * voice call. A reminder still comes, with its fixed text and without a model call.
 *
 * The device keeps the choice, so it holds across a restart.
 */
export const useAutomaticResponseStore = defineStore('automatic-response', () => {
  /** On by default. The features that call a model have their own settings, and this switch pauses all of them. */
  const enabled = useLocalStorageManualReset<boolean>('automatic-response/enabled', true)

  function toggle() {
    enabled.value = !enabled.value
  }

  function resetState() {
    enabled.reset()
  }

  return { enabled, toggle, resetState }
})
