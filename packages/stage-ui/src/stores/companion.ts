import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

/**
 * Whether the character is at the device of the owner.
 *
 * The desktop app can put her away and go on in the background. While `shown` is false, this window draws no character,
 * speaks and listens to nothing, does not look at the screen, and starts no talk of its own. The chat, the memory, and
 * the tasks of the owner go on.
 *
 * Only the window that hosts the stage follows the app, so the state stays in that window. The web app always shows her.
 */
export const useCompanionStore = defineStore('companion', () => {
  const shown = shallowRef(true)
  return { shown }
})
