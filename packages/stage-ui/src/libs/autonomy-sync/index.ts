import type { Intention, MoodState, ReminderMission } from '@proj-airi/core-agent'

import type { DiaryCoverage, DiaryEntry } from '../diary'
import type { DocumentFields, LocalDocumentChanges } from '../document-sync'

import { array, integer, literal, maxLength, maxValue, minLength, minValue, number, object, optional, picklist, pipe, regex, safeParse, string, union } from 'valibot'

import { DIARY_LIMITS } from '../diary'

/**
 * A reminder from another device. Values come from other devices, so this is a trust boundary. The server keeps the
 * record as JSON and does not read it.
 */
const ReminderSchema = object({
  id: pipe(string(), minLength(1), maxLength(64)),
  sessionId: string(),
  template: literal('reminder'),
  status: picklist(['scheduled', 'running', 'done', 'stopped', 'missed']),
  nextRunAt: optional(number()),
  lastRunAt: optional(number()),
  endReason: optional(picklist(['time', 'owner', 'away', 'quiet', 'target-closed', 'condition'])),
  createdAt: number(),
  updatedAt: number(),
  values: object({
    text: pipe(string(), minLength(1), maxLength(2_000)),
    at: string(),
    repeat: union([
      object({ kind: literal('once') }),
      object({ kind: literal('daily') }),
      object({ kind: literal('weekdays') }),
      object({ kind: literal('weekly'), days: array(pipe(number(), integer(), minValue(0))) }),
      object({ kind: literal('interval'), minutes: pipe(number(), minValue(1)) }),
    ]),
  }),
})

const ProfileSchema = object({
  text: pipe(string(), minLength(1), maxLength(4_000)),
  updatedAt: number(),
})

const IntentionSchema = object({
  id: pipe(string(), minLength(1), maxLength(64)),
  text: pipe(string(), minLength(1), maxLength(2_000)),
  createdAt: number(),
  expiresAt: number(),
})

const CharacterIdSchema = pipe(string(), minLength(1))
const MoodLevelSchema = pipe(number(), minValue(-1), maxValue(1))
const DaySchema = pipe(string(), regex(/^\d{4}-\d{2}-\d{2}$/))

const MoodSchema = object({
  characterId: CharacterIdSchema,
  feeling: MoodLevelSchema,
  temper: MoodLevelSchema,
  at: number(),
})

const DiaryEntrySchema = object({
  characterId: CharacterIdSchema,
  day: DaySchema,
  text: pipe(string(), minLength(1), maxLength(DIARY_LIMITS.maxTextLength)),
  topic: optional(pipe(string(), maxLength(DIARY_LIMITS.maxTopicLength))),
  writtenAt: number(),
})

const DiaryCoverageSchema = object({
  characterId: CharacterIdSchema,
  day: DaySchema,
  throughAt: number(),
})

/**
 * The kinds of synced records. Small talk, commentary, and watches belong to the screen of one device.
 *
 * `diary-coverage` tells what a character wrote about already. Without it, the next device that holds the floor writes
 * about the same day again.
 */
export type AutonomyRecordKind = 'reminder' | 'intention' | 'profile' | 'mood' | 'diary-entry' | 'diary-coverage'

/** The id of the one document of the owner profile. */
export const PROFILE_DOCUMENT_ID = 'owner-profile'

// These records have no id of their own. The name of what they describe is the id, so each device writes the same document.
function moodDocumentId(characterId: string) {
  return `mood:${characterId}`
}

function diaryEntryDocumentId({ characterId, day }: Pick<DiaryEntry, 'characterId' | 'day'>) {
  return `diary:${day}:${characterId}`
}

function diaryCoverageDocumentId(characterId: string) {
  return `diary-coverage:${characterId}`
}

/** A reminder or an intention as the fields of one document. JSON drops reactive proxies and `undefined`. */
export function reminderToFields(reminder: ReminderMission): DocumentFields {
  return { kind: 'reminder', record: JSON.parse(JSON.stringify(reminder)) }
}

export function intentionToFields(intention: Intention): DocumentFields {
  return { kind: 'intention', record: JSON.parse(JSON.stringify(intention)) }
}

export function profileToFields(profile: { text: string, updatedAt: number }): DocumentFields {
  return { kind: 'profile', record: { text: profile.text, updatedAt: profile.updatedAt } }
}

/** The moods of the characters as documents, by document id. */
export function moodsToDocuments(moods: Readonly<Record<string, MoodState>>): Record<string, DocumentFields> {
  return Object.fromEntries(Object.entries(moods).map(([characterId, { feeling, temper, at }]) =>
    [moodDocumentId(characterId), { kind: 'mood', record: { characterId, feeling, temper, at } }]))
}

/** The diary of the characters as documents, by document id. */
export function diaryToDocuments(entries: readonly DiaryEntry[], covered: Readonly<Record<string, DiaryCoverage>>): Record<string, DocumentFields> {
  return Object.fromEntries([
    ...entries.map(({ characterId, day, text, topic, writtenAt }) =>
      [diaryEntryDocumentId({ characterId, day }), { kind: 'diary-entry', record: { characterId, day, text, ...(topic ? { topic } : {}), writtenAt } }] as const),
    ...Object.entries(covered).map(([characterId, { day, throughAt }]) =>
      [diaryCoverageDocumentId(characterId), { kind: 'diary-coverage', record: { characterId, day, throughAt } }] as const),
  ])
}

/** The changes of one sync round, for each kind of record. */
export interface AutonomyChanges {
  reminders: { saved: ReminderMission[], removed: string[] }
  intentions: { saved: Intention[], removed: string[] }
  /** The owner profile of another device, `null` when another device cleared it, or undefined without a change. */
  profile?: { text: string, updatedAt: number } | null
  /** By character. A mood is never removed. */
  moods: Record<string, MoodState>
  /** `covered` is by character. An entry that the owner deleted stays covered. */
  diary: { saved: DiaryEntry[], removed: Pick<DiaryEntry, 'characterId' | 'day'>[], covered: Record<string, DiaryCoverage> }
  /** The ids of upserts with invalid fields. Their local records stay as they are. */
  rejected: string[]
}

/**
 * Splits the changes of one sync round by kind, and checks each record.
 *
 * - An upsert whose record does not fit its kind is rejected, and its id does not match its record.
 * - A removal goes to the kind of the local record with that id.
 * - A local record that lost a conflict is dropped. A copy of a reminder would remind the owner twice, and only the
 *   device that holds the floor changes a reminder while it runs. A character has one mood, and one entry for a day.
 */
export function splitAutonomyChanges(changes: LocalDocumentChanges, local: { reminderIds: ReadonlySet<string>, intentionIds: ReadonlySet<string>, diaryEntries: readonly DiaryEntry[] }): AutonomyChanges {
  const result: AutonomyChanges = {
    reminders: { saved: [], removed: [] },
    intentions: { saved: [], removed: [] },
    moods: {},
    diary: { saved: [], removed: [], covered: {} },
    rejected: [],
  }
  for (const [id, fields] of Object.entries(changes.upserts)) {
    if (fields.kind === 'reminder') {
      const parsed = safeParse(ReminderSchema, fields.record)
      if (parsed.success && parsed.output.id === id) {
        result.reminders.saved.push(parsed.output)
        continue
      }
    }
    else if (fields.kind === 'intention') {
      const parsed = safeParse(IntentionSchema, fields.record)
      if (parsed.success && parsed.output.id === id) {
        result.intentions.saved.push(parsed.output)
        continue
      }
    }
    else if (fields.kind === 'profile' && id === PROFILE_DOCUMENT_ID) {
      const parsed = safeParse(ProfileSchema, fields.record)
      if (parsed.success) {
        result.profile = parsed.output
        continue
      }
    }
    else if (fields.kind === 'mood') {
      const parsed = safeParse(MoodSchema, fields.record)
      if (parsed.success && moodDocumentId(parsed.output.characterId) === id) {
        const { characterId, ...state } = parsed.output
        result.moods[characterId] = state
        continue
      }
    }
    else if (fields.kind === 'diary-entry') {
      const parsed = safeParse(DiaryEntrySchema, fields.record)
      if (parsed.success && diaryEntryDocumentId(parsed.output) === id) {
        result.diary.saved.push(parsed.output)
        continue
      }
    }
    else if (fields.kind === 'diary-coverage') {
      const parsed = safeParse(DiaryCoverageSchema, fields.record)
      if (parsed.success && diaryCoverageDocumentId(parsed.output.characterId) === id) {
        const { characterId, ...coverage } = parsed.output
        result.diary.covered[characterId] = coverage
        continue
      }
    }
    result.rejected.push(id)
  }
  const removals = new Set(changes.removals)
  result.diary.removed = local.diaryEntries.filter(entry => removals.has(diaryEntryDocumentId(entry)))
  for (const id of removals) {
    if (id === PROFILE_DOCUMENT_ID)
      result.profile = null
    else if (local.reminderIds.has(id))
      result.reminders.removed.push(id)
    else if (local.intentionIds.has(id))
      result.intentions.removed.push(id)
  }
  return result
}
