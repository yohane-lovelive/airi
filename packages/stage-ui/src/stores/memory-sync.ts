import { defineStore } from 'pinia'
import { computed } from 'vue'

import { hasCloud } from '../libs/server'
import { useMemoryStore } from './memory'

/**
 * Tells whether the server of this device runs the memory features of this fork.
 *
 * The memory store syncs the memories with every server. Only a self-hosted server has the search by meaning, the
 * device floor, and the sync of reminders and intentions. The hosted server has no such routes, so `active` stays off
 * there, and recall compares shared characters.
 *
 * Use when:
 * - Recall by meaning, the short index, the device floor, or the sync of reminders and intentions decides to run.
 */
export const useMemorySyncStore = defineStore('memory-sync', () => {
  const memory = useMemoryStore()
  const active = computed(() => memory.syncActive && !hasCloud())
  /** The server answers a search by meaning only for entries that it has. Entries that changed later are not there. */
  const lastSyncedAt = computed(() => memory.lastSyncedAt)

  return {
    active,
    lastSyncedAt,
  }
})
