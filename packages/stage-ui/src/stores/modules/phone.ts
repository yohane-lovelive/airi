import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'

/** Whether phones can use this desktop app. */
export const PHONE_ENABLED_SETTING = defineDeviceSetting('phone', 'enabled')

/**
 * Tells the list of modules whether the owner opened this desktop app to phones.
 *
 * The main process owns the switch, because it opens the port before a window loads. Its settings page is the only place
 * that changes the switch, and it copies each state here.
 */
export const usePhoneStore = defineStore('phone', () => {
  const enabled = useDeviceSetting<boolean>(PHONE_ENABLED_SETTING, false)
  return { enabled }
})
