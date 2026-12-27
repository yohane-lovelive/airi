import type { ChatHistoryItem, MissionInstance } from '@proj-airi/core-agent'

import type { DiaryEntry } from './diary'

import { describe, expect, it } from 'vitest'

import { composeDiaryPrompt, DIARY_LIMITS, diaryDayOf, diaryDayToWrite, diaryLog, diaryPart, recentDiaryEntries } from './diary'

const MINUTE = 60_000

function at(day: number, hour: number, minute = 0) {
  return new Date(2026, 11, day, hour, minute).getTime()
}

function owner(text: string, createdAt: number): ChatHistoryItem {
  return { id: `owner-${createdAt}`, role: 'user', content: text, createdAt }
}

function reply(text: string, createdAt: number, proactive = false): ChatHistoryItem {
  return { id: `reply-${createdAt}`, role: 'assistant', content: text, slices: [], tool_results: [], createdAt, ...(proactive ? { proactive: { turnId: 'turn', source: 'initiative' } } : {}) }
}

function entry(day: string, changes: Partial<DiaryEntry> = {}): DiaryEntry {
  return { characterId: 'airi', day, text: `Entry of ${day}`, writtenAt: 0, ...changes }
}

describe('diary', () => {
  it('counts a late night to the day before', () => {
    expect(diaryDayOf(at(25, 3, 59))).toBe('2026-12-24')
    expect(diaryDayOf(at(25, 4))).toBe('2026-12-25')
  })

  it('writes about a day that ended, and about today only in a quiet evening', () => {
    const talk = [owner('Hello', at(25, 21)), reply('Hi', at(25, 21, 1))]
    expect(diaryDayToWrite(talk, undefined, at(25, 21, 50))).toBeUndefined()
    expect(diaryDayToWrite(talk, undefined, at(25, 22, 5))).toBe('2026-12-25')
    expect(diaryDayToWrite([...talk, owner('More', at(25, 21, 55))], undefined, at(25, 22, 5))).toBeUndefined()
    expect(diaryDayToWrite(talk, undefined, at(26, 9))).toBe('2026-12-25')
  })

  it('writes one entry for a day, and none without words of the owner', () => {
    const talk = [owner('Hello', at(25, 21)), owner('Good night', at(25, 23, 30))]
    const covered = { day: '2026-12-25', throughAt: at(25, 21) }
    expect(diaryDayToWrite(talk, covered, at(26, 9))).toBeUndefined()
    expect(diaryDayToWrite([reply('Are you there?', at(25, 12), true)], undefined, at(26, 9))).toBeUndefined()
    expect(diaryDayToWrite([owner('Hello', at(1, 12))], undefined, at(25, 9))).toBeUndefined()
  })

  it('gives the rest of a late talk to the next entry', () => {
    const messages = [owner('Old', at(20, 12)), owner('Hello', at(25, 21)), owner('Late', at(25, 23, 30)), owner('Next day', at(26, 12))]
    const read = (part: readonly ChatHistoryItem[]) => part.map(message => message.content)
    expect(read(diaryPart(messages, '2026-12-26', { day: '2026-12-25', throughAt: at(25, 21) }))).toEqual(['Late', 'Next day'])
    expect(read(diaryPart(messages, '2026-12-26', undefined))).toEqual(['Next day'])
    // The owner asks for the entry of today again, so it reads the whole day.
    expect(read(diaryPart(messages, '2026-12-26', { day: '2026-12-26', throughAt: at(26, 12) }))).toEqual(['Next day'])
  })

  it('keeps the words of the owner when a commentary fills the day', () => {
    const lines = Array.from({ length: 600 }, (_, index) => reply(`Commentary line ${index} ${'x'.repeat(60)}`, at(25, 10) + index * MINUTE, true))
    const log = diaryLog([owner('Watch me play', at(25, 10)), ...lines, owner('That was fun', at(25, 21))])
    expect(log).toContain('10:00 Owner: Watch me play')
    expect(log).toContain('21:00 Owner: That was fun')
    expect(log).toContain('Commentary line')
    expect(log.length).toBeLessThan(DIARY_LIMITS.maxLogChars + 100)
  })

  it('names what they did together', () => {
    const mission = { id: 'm', template: 'commentary', status: 'done', createdAt: at(25, 20), updatedAt: at(25, 20, 40), values: { app: 'Game', minutes: 60, endsAt: at(25, 21) } } as unknown as MissionInstance
    expect(diaryLog([owner('Hello', at(25, 19))], [mission])).toContain('- 20:00: you commented live on "Game", for about 40 minutes')
  })

  it('tells a reply the newest entries of its own character', () => {
    const entries = [entry('2026-12-25', { topic: 'the trip' }), entry('2026-12-24'), entry('2026-12-23'), entry('2026-12-25', { characterId: 'other', text: 'Secret' })]
    const recent = recentDiaryEntries(entries, 'airi', at(26, 12))
    expect(recent.map(({ day }) => day)).toEqual(['2026-12-24', '2026-12-25'])
    expect(composeDiaryPrompt(recent)).toContain('- 2026-12-25: Entry of 2026-12-25 (You wanted to talk about: the trip)')
    expect(composeDiaryPrompt(recentDiaryEntries(entries, 'airi', at(30, 12)))).toBe('')
  })
})
