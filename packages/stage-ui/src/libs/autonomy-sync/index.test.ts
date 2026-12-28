import type { Intention, ReminderMission } from '@proj-airi/core-agent'

import { describe, expect, it } from 'vitest'

import { diaryToDocuments, intentionToFields, moodsToDocuments, PROFILE_DOCUMENT_ID, profileToFields, reminderToFields, splitAutonomyChanges } from '.'

const REMINDER: ReminderMission = {
  id: 'r1',
  sessionId: 'session-1',
  template: 'reminder',
  status: 'scheduled',
  nextRunAt: 2_000,
  createdAt: 1_000,
  updatedAt: 1_000,
  values: { text: '薬を飲む', at: '2026-11-03T09:00', repeat: { kind: 'weekly', days: [1, 3] } },
}

const INTENTION: Intention = { id: 'i1', text: '旅行の話を聞く', createdAt: 1_000, expiresAt: 90_000 }

const NONE = { reminderIds: new Set<string>(), intentionIds: new Set<string>(), diaryEntries: [] }

describe('autonomy record fields', () => {
  it('keeps a reminder and an intention as a kind and a plain JSON record', () => {
    expect(reminderToFields({ ...REMINDER, lastRunAt: undefined })).toEqual({ kind: 'reminder', record: REMINDER })
    expect(intentionToFields(INTENTION)).toEqual({ kind: 'intention', record: INTENTION })
  })
})

describe('splitAutonomyChanges', () => {
  it('takes valid records of each kind, and refuses records that do not fit their kind or their id', () => {
    const split = splitAutonomyChanges({
      upserts: {
        r1: reminderToFields(REMINDER),
        i1: intentionToFields(INTENTION),
        broken: { kind: 'reminder', record: { ...REMINDER, id: 'broken', status: 'paused' } },
        moved: reminderToFields(REMINDER),
        unknown: { kind: 'watch', record: {} },
      },
      removals: [],
      conflictCopies: [],
    }, NONE)

    expect(split.reminders.saved).toEqual([REMINDER])
    expect(split.intentions.saved).toEqual([INTENTION])
    expect(split.rejected).toEqual(['broken', 'moved', 'unknown'])
  })

  it('sends each removal to the kind of its local record, and drops the local side of a lost conflict', () => {
    const split = splitAutonomyChanges({
      upserts: {},
      removals: ['r1', 'i1', 'missing'],
      conflictCopies: [{ documentId: 'r1', fields: reminderToFields(REMINDER) }],
    }, { reminderIds: new Set(['r1']), intentionIds: new Set(['i1']), diaryEntries: [] })

    expect(split).toEqual({
      reminders: { saved: [], removed: ['r1'] },
      intentions: { saved: [], removed: ['i1'] },
      moods: {},
      diary: { saved: [], removed: [], covered: {} },
      rejected: [],
    })
  })

  it('takes the owner profile of its own document, and clears it on a removal', () => {
    const profile = { text: 'ラーメンが好き', updatedAt: 5 }

    expect(splitAutonomyChanges({ upserts: { [PROFILE_DOCUMENT_ID]: profileToFields(profile) }, removals: [], conflictCopies: [] }, NONE).profile).toEqual(profile)
    expect(splitAutonomyChanges({ upserts: { other: profileToFields(profile) }, removals: [], conflictCopies: [] }, NONE).rejected).toEqual(['other'])
    expect(splitAutonomyChanges({ upserts: {}, removals: [PROFILE_DOCUMENT_ID], conflictCopies: [] }, NONE).profile).toBeNull()
    expect(splitAutonomyChanges({ upserts: {}, removals: [], conflictCopies: [] }, NONE).profile).toBeUndefined()
  })

  it('brings the moods and the diary of another device back as they were', () => {
    const moods = { 'card-1': { feeling: 0.4, temper: -0.1, at: 5 } }
    const entry = { characterId: 'card-1', day: '2026-12-28', text: '一緒に散歩した', topic: '次の休み', writtenAt: 6 }
    const covered = { 'card-1': { day: '2026-12-28', throughAt: 7 } }
    const upserts = { ...moodsToDocuments(moods), ...diaryToDocuments([entry], covered) }

    const split = splitAutonomyChanges({ upserts, removals: [], conflictCopies: [] }, NONE)
    expect(split.moods).toEqual(moods)
    expect(split.diary).toEqual({ saved: [entry], removed: [], covered })
    expect(split.rejected).toEqual([])
  })

  it('removes a diary entry that another device deleted, and refuses a mood out of its range', () => {
    const entry = { characterId: 'card-1', day: '2026-12-28', text: '一緒に散歩した', writtenAt: 6 }
    const [removal] = Object.keys(diaryToDocuments([entry], {}))
    const upserts = moodsToDocuments({ 'card-1': { feeling: 4, temper: 0, at: 5 } })

    const split = splitAutonomyChanges({ upserts, removals: [removal], conflictCopies: [] }, { ...NONE, diaryEntries: [entry] })
    expect(split.diary.removed).toEqual([entry])
    expect(split.moods).toEqual({})
    expect(split.rejected).toEqual(Object.keys(upserts))
  })
})
