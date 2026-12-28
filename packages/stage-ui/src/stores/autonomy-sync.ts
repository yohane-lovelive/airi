import type { ReminderMission } from '@proj-airi/core-agent'

import { defineStore, storeToRefs } from 'pinia'
import { computed } from 'vue'

import { useLeaderDocumentSync } from '../composables/use-leader-document-sync'
import { diaryToDocuments, intentionToFields, moodsToDocuments, PROFILE_DOCUMENT_ID, profileToFields, reminderToFields, splitAutonomyChanges } from '../libs/autonomy-sync'
import { useAuthStore } from './auth'
import { useDiaryStore } from './diary'
import { useIntentionsStore } from './intentions'
import { useMemorySyncStore } from './memory-sync'
import { useMissionsStore } from './missions'
import { useMoodStore } from './mood'
import { useOwnerProfileStore } from './owner-profile'

function isReminder(mission: { template: string }): mission is ReminderMission {
  return mission.template === 'reminder'
}

/**
 * Synchronizes the reminders, the intentions, the owner profile, the moods, and the diary of this device with the
 * account on the server. The device that holds the floor runs the reminders and writes the diary, and the character has
 * the same mood on every device. Small talk, commentary, and watches stay on their device, because they belong to its
 * screen.
 *
 * A run follows each change on this device. The account sync starts one when another device changed a record.
 *
 * Use when:
 * - An app starts its renderer. Call `initialize` once with the synced Pinia runtime.
 *
 * Expects:
 * - The memory sync is active. The floor and this sync turn on together, or two devices would remind the owner twice.
 */
export const useAutonomySyncStore = defineStore('autonomy-sync', () => {
  const { userId } = storeToRefs(useAuthStore())
  const memorySync = useMemorySyncStore()
  const missions = useMissionsStore()
  const intentions = useIntentionsStore()
  const ownerProfile = useOwnerProfileStore()
  const mood = useMoodStore()
  const diary = useDiaryStore()

  const sync = useLeaderDocumentSync({
    name: 'autonomy-records',
    path: '/api/v1/autonomy-records',
    active: () => memorySync.active,
    userId,
    changeSignal: () => [missions.changeCount, intentions.changeCount, ownerProfile.changeCount, mood.states, diary.entries, diary.covered],
    prepare: async () => {
      await Promise.all([missions.ready(), intentions.ready(), ownerProfile.ready()])
    },
    readLocal: () => ({
      ...Object.fromEntries([
        ...missions.missions.filter(isReminder).map(reminder => [reminder.id, reminderToFields(reminder)] as const),
        ...intentions.intentions.map(intention => [intention.id, intentionToFields(intention)] as const),
        ...(ownerProfile.profile ? [[PROFILE_DOCUMENT_ID, profileToFields(ownerProfile.profile)] as const] : []),
      ]),
      ...moodsToDocuments(mood.states),
      ...diaryToDocuments(diary.entries, diary.covered),
    }),
    async applyLocal(changes) {
      const split = splitAutonomyChanges(changes, {
        reminderIds: new Set(missions.missions.filter(isReminder).map(reminder => reminder.id)),
        intentionIds: new Set(intentions.intentions.map(intention => intention.id)),
        diaryEntries: diary.entries,
      })
      // Each store writes its records before this function awaits anything.
      mood.applySyncMoods(split.moods)
      diary.applySyncDiary(split.diary)
      const saves = [
        missions.applySyncReminders(split.reminders.saved, split.reminders.removed),
        intentions.applySyncIntentions(split.intentions.saved, split.intentions.removed),
        ...(split.profile !== undefined ? [ownerProfile.applySyncProfile(split.profile ?? undefined)] : []),
      ]
      await Promise.all(saves)
      return { rejected: split.rejected }
    },
  })

  /** Whether the records of this device can be trusted for a reminder: a run compared them with the account, or nothing syncs. */
  const checked = computed(() => !memorySync.active || sync.hasRun.value)

  return {
    checked,
    initialize: sync.initialize,
    dispose: sync.dispose,
    synchronizeRecords: sync.synchronize,
  }
})
