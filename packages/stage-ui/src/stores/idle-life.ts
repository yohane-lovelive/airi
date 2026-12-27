import type { IdleLifePace } from '@proj-airi/core-agent'

import type { OwnerPresenceSource } from '../libs/initiative/presence'

import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'
import { shallowRef } from 'vue'

// The settings that this module reads and writes.
defineDeviceSetting('idle-life', 'enabled')
defineDeviceSetting('idle-life', 'pace')

/**
 * The owner settings of what the character does while nobody talks, for example a stretch or a read of a book.
 * It calls no model, so it is on by default.
 *
 * Use when:
 * - Settings show or change it.
 * - The stage runs it. An app gives the presence of the owner, so the character notices when the owner leaves.
 */
export const useIdleLifeStore = defineStore('idle-life', () => {
  const enabled = useDeviceSetting<boolean>('idle-life.enabled', true)
  const pace = useDeviceSetting<IdleLifePace>('idle-life.pace', 'normal')
  /** Undefined in an app that cannot tell. The owner then counts as present. */
  const presenceSource = shallowRef<OwnerPresenceSource>()

  return { enabled, pace, presenceSource }
})
