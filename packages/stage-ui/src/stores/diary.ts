import type { DiaryCoverage, DiaryEntry } from '../libs/diary'

import { defineProfileSetting, useProfileSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'

import { composeDiaryPrompt, DIARY_LIMITS, recentDiaryEntries } from '../libs/diary'

export type { DiaryEntry } from '../libs/diary'

// The settings that this module reads and writes. The sync of the settings leaves the diary out: its entries are records
// of `useAutonomySyncStore`, which only a self-hosted server has.
defineProfileSetting('diary', 'enabled', { syncGroup: 'none' })
defineProfileSetting('diary', 'entries', { syncGroup: 'none' })
defineProfileSetting('diary', 'covered', { syncGroup: 'none' })

/** The entries that the diary keeps, newest day first. */
function keptEntries(entries: readonly DiaryEntry[]) {
  return entries.toSorted((left, right) => right.day.localeCompare(left.day)).slice(0, DIARY_LIMITS.maxEntries)
}

function isEntryOf(entry: DiaryEntry, { characterId, day }: Pick<DiaryEntry, 'characterId' | 'day'>) {
  return entry.characterId === characterId && entry.day === day
}

/**
 * The diary of each character: one short entry for a day with the owner. The next replies know the newest entries, so
 * she can go on with something from yesterday. `useDiaryWorkStore` writes the entries.
 *
 * An entry costs one model call, so the diary is off by default.
 */
export const useDiaryStore = defineStore('diary', () => {
  const enabled = useProfileSetting<boolean>('diary.enabled', false)
  /** The entries of all characters, newest day first. */
  const entries = useProfileSetting<DiaryEntry[]>('diary.entries', [])
  /** What each character wrote about already. A deleted entry stays covered, so she does not write it again. */
  const covered = useProfileSetting<Record<string, DiaryCoverage>>('diary.covered', {})

  /** Saves an entry, and replaces the entry of the same day. `throughAt` is the time of the newest message that it covers. */
  function save(entry: DiaryEntry, throughAt: number) {
    entries.value = keptEntries([entry, ...entries.value.filter(other => !isEntryOf(other, entry))])
    covered.value = { ...covered.value, [entry.characterId]: { day: entry.day, throughAt } }
  }

  function remove(entry: Pick<DiaryEntry, 'characterId' | 'day'>) {
    entries.value = entries.value.filter(other => !isEntryOf(other, entry))
  }

  /** Takes the changes of another device. */
  function applySyncDiary(changes: { saved: DiaryEntry[], removed: Pick<DiaryEntry, 'characterId' | 'day'>[], covered: Record<string, DiaryCoverage> }) {
    const changed = [...changes.saved, ...changes.removed]
    if (changed.length)
      entries.value = keptEntries([...changes.saved, ...entries.value.filter(entry => !changed.some(other => isEntryOf(entry, other)))])
    if (Object.keys(changes.covered).length)
      covered.value = { ...covered.value, ...changes.covered }
  }

  /** The newest entries of a character that she can still talk about, oldest first. */
  function recentOf(characterId: string, now = Date.now()) {
    return enabled.value ? recentDiaryEntries(entries.value, characterId, now) : []
  }

  /** The diary part of the system prompt of a character. */
  function promptOf(characterId: string) {
    return composeDiaryPrompt(recentOf(characterId))
  }

  return { enabled, entries, covered, save, remove, applySyncDiary, recentOf, promptOf }
})
