import type { MoodEvent, MoodState } from './mood'

import { describe, expect, it } from 'vitest'

import { moodAt, moodText, moveMood } from './mood'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const CHARACTER = 'character-1'

function at(ms: number) {
  return { now: ms, localDay: `day-${Math.floor(ms / DAY)}` }
}

function after(events: readonly MoodEvent[], from?: MoodState, start = 0) {
  return events.reduce<MoodState | undefined>((state, event, index) => moveMood(state, event, at(start + index * 60_000), CHARACTER), from)!
}

describe('mood', () => {
  it('rises with the talk of the owner, and comes back within hours', () => {
    const talk = after(Array.from({ length: 5 }, () => ({ type: 'owner-message' })))
    const start = moodAt(undefined, at(0), CHARACTER).feeling
    const soon = moodAt(talk, at(5 * 60_000), CHARACTER).feeling
    const later = moodAt(talk, at(8 * HOUR), CHARACTER).feeling
    expect(soon).toBeGreaterThan(start + 0.4)
    expect(Math.abs(later - start)).toBeLessThan(0.15)
  })

  it('keeps the mood of a day of talk for days', () => {
    const { temper } = after(Array.from({ length: 30 }, () => ({ type: 'owner-message' })))
    const state = { feeling: 0, temper, at: 0 }
    expect(temper).toBeGreaterThan(0.4)
    expect(moodAt(state, at(DAY), CHARACTER).temper).toBeGreaterThan(0.25)
    expect(moodAt(state, at(10 * DAY), CHARACTER).temper).toBeLessThan(0.05)
  })

  it('never gets lower than the swing of a day while the owner is away', () => {
    const cheerful = after(Array.from({ length: 30 }, () => ({ type: 'owner-message' })))
    for (let day = 0; day < 60; day++) {
      const { feeling } = moodAt(cheerful, at(day * DAY + 12 * HOUR), CHARACTER)
      expect(feeling).toBeGreaterThanOrEqual(-0.25)
    }
  })

  it('has different days, and the same mood for each read of a day', () => {
    const days = Array.from({ length: 40 }, (_, day) => moodAt(undefined, at(day * DAY), CHARACTER).feeling)
    expect(Math.max(...days)).toBeGreaterThan(0.12)
    expect(Math.min(...days)).toBeLessThan(-0.12)
    expect(moodAt(undefined, at(3 * DAY + HOUR), CHARACTER).feeling).toBe(days[3])
  })

  it('follows the emotions of her own lines', () => {
    const start = moodAt(undefined, at(0), CHARACTER)
    const sad = moveMood(undefined, { type: 'felt', emotion: 'sad', intensity: 1 }, at(0), CHARACTER)
    const happy = moveMood(undefined, { type: 'felt', emotion: 'happy', intensity: 0.5 }, at(0), CHARACTER)
    const neutral = moveMood(undefined, { type: 'felt', emotion: 'think', intensity: 1 }, at(0), CHARACTER)
    expect(sad.feeling).toBeLessThan(start.feeling)
    expect(sad.temper).toBeLessThan(0)
    expect(happy.feeling).toBeCloseTo(start.feeling + 0.06)
    expect(neutral.feeling).toBe(start.feeling)
  })

  it('stays between -1 and 1', () => {
    const best = after(Array.from({ length: 500 }, () => ({ type: 'owner-message' })))
    const worst = after(Array.from({ length: 500 }, () => ({ type: 'felt', emotion: 'sad', intensity: 1 })))
    expect(best.feeling).toBeLessThanOrEqual(1)
    expect(best.temper).toBeLessThanOrEqual(1)
    expect(worst.feeling).toBeGreaterThanOrEqual(-1)
    expect(worst.temper).toBeGreaterThanOrEqual(-1)
  })

  it('gives a reply no text for an ordinary mood', () => {
    expect(moodText({ feeling: 0.1, temper: -0.1 })).toBeUndefined()
    expect(moodText({ feeling: 0.4, temper: 0 })).toContain('in a good mood')
    expect(moodText({ feeling: 0, temper: 0.5 })).toContain('The last days were good.')
    expect(moodText({ feeling: -0.7, temper: 0 })).toContain('Your mood now: low.')
  })
})
