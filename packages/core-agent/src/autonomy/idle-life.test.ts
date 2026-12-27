import type { IdleLifeAction, IdleLifeSituation, IdleLifeState } from './idle-life'

import { describe, expect, it } from 'vitest'

import { createIdleLifeState, IDLE_LIFE_LIMITS, startedIdleAction, stepIdleLife } from './idle-life'

const START = Date.UTC(2026, 11, 25, 6)
const MINUTE = 60_000

/** A random source that repeats, so a run has the same choices each time. */
function seeded(seed = 7) {
  let value = seed
  return () => {
    value = (value * 48_271) % 2_147_483_647
    return value / 2_147_483_647
  }
}

function situation(now: number, changes: Partial<IdleLifeSituation> = {}): IdleLifeSituation {
  return { now, localMinutes: 14 * 60, busy: false, ownerAway: false, watching: false, screenChanged: false, energy: 1, mood: 0, ...changes }
}

/**
 * Runs the policy each second, as the stage does. Each action takes as long as it asks for, and 5 seconds at least.
 */
function live(minutes: number, changes: (now: number) => Partial<IdleLifeSituation> = () => ({}), pace: 'calm' | 'normal' | 'lively' = 'normal') {
  const random = seeded()
  let state: IdleLifeState = createIdleLifeState(START)
  const played: { action: IdleLifeAction | 'stop', at: number, seconds: number }[] = []
  for (let now = START; now < START + minutes * MINUTE; now += 1000) {
    const step = stepIdleLife(state, situation(now, changes(now)), random)
    state = step.state
    if (step.command?.kind === 'stop')
      played.push({ action: 'stop', at: now - START, seconds: 0 })
    if (step.command?.kind === 'play') {
      const { action, seconds } = step.command
      played.push({ action, at: now - START, seconds })
      state = startedIdleAction(state, action, Math.max(5, seconds) * 1000, now, pace, random)
    }
  }
  return played
}

describe('stepIdleLife', () => {
  it('keeps her eyes on a video that they watch together', () => {
    const played = new Set(live(180, now => ({ watching: true, screenChanged: now % 10_000 === 0 })).map(({ action }) => action))
    expect([...played].toSorted()).toEqual(['cross-arms', 'hands-behind', 'stretch', 'tilt-head', 'yawn'])
  })

  it('reads more beside an owner who works', () => {
    const reads = (changes: Partial<IdleLifeSituation>) => live(600, () => changes).filter(({ action }) => action === 'read').length
    expect(reads({ workingSince: START - 11 * MINUTE })).toBeGreaterThan(reads({}))
  })

  it('does something now and then, and repeats none of the last three actions', () => {
    const played = live(120)
    const actions = played.map(entry => entry.action)

    expect(new Set(actions).size).toBeGreaterThanOrEqual(8)
    actions.forEach((action, index) => expect(actions.slice(Math.max(0, index - 3), index)).not.toContain(action))
    // The pause between two actions stays in its range.
    for (const [index, entry] of played.slice(1).entries()) {
      const pause = entry.at - played[index].at - Math.max(5, played[index].seconds) * 1000
      expect(pause).toBeGreaterThanOrEqual(IDLE_LIFE_LIMITS.pauseMs.min)
      expect(pause).toBeLessThanOrEqual(IDLE_LIFE_LIMITS.pauseMs.max + 1000)
    }
  })

  it('does less at a calm pace and more at a lively one', () => {
    const [calm, normal, lively] = (['calm', 'normal', 'lively'] as const).map(pace => live(60, undefined, pace).length)

    expect(calm).toBeLessThan(normal)
    expect(normal).toBeLessThan(lively)
  })

  it('gets sleepy at night, and hums when the mood is good', () => {
    const share = (changes: Partial<IdleLifeSituation>, wanted: IdleLifeAction[]) => {
      const played = live(600, () => changes)
      return played.filter(entry => wanted.includes(entry.action as IdleLifeAction)).length / played.length
    }

    expect(share({ localMinutes: 60 }, ['yawn', 'doze'])).toBeGreaterThan(2 * share({}, ['yawn', 'doze']))
    expect(share({ mood: 0.8 }, ['hum'])).toBeGreaterThan(share({}, ['hum']))
  })

  it('sleeps while the owner is away, and wakes and waves at the return', () => {
    const played = live(40, now => ({ ownerAway: now >= START + 5 * MINUTE && now < START + 30 * MINUTE }))
    const [yawn, doze] = played.filter(entry => entry.at >= 5 * MINUTE)
    expect([yawn.action, doze.action]).toEqual(['yawn', 'doze'])
    expect(doze.at - yawn.at).toBeLessThan(10_000)
    const away = played.filter(entry => entry.at >= 6 * MINUTE && entry.at < 30 * MINUTE).map(entry => entry.action)
    const back = played.filter(entry => entry.at >= 30 * MINUTE).map(entry => entry.action)

    expect(new Set(away.filter(action => action !== 'yawn'))).toEqual(new Set(['doze']))
    expect(back.slice(0, 2)).toEqual(['wake', 'wave'])
  })

  it('gets sleepy at once when the owner is away from the start', () => {
    expect(live(1, () => ({ ownerAway: true })).slice(0, 2)).toMatchObject([{ action: 'yawn', at: 0 }, { action: 'doze' }])
  })

  it('stops for speech, and waves after the line when the owner came back during it', () => {
    const awayFrom = START + 2 * MINUTE
    const backAt = START + 20 * MINUTE
    const played = live(22, now => ({ ownerAway: now >= awayFrom && now < backAt, busy: now >= backAt && now < backAt + 10_000 }))
    const back = played.filter(entry => entry.at >= 20 * MINUTE)

    expect(back[0]).toMatchObject({ action: 'stop', at: 20 * MINUTE })
    expect(back[1]).toMatchObject({ action: 'wave', at: 20 * MINUTE + 10_000 })
  })

  it('looks worried after each hour of work, and not after a break', () => {
    const peeks = (workingSince: (now: number) => number) => live(150, now => ({ workingSince: workingSince(now) })).filter(entry => entry.action === 'peek').length

    expect(peeks(() => START)).toBe(2)
    // A break at 50 minutes starts the time again.
    expect(peeks(now => now < START + 50 * MINUTE ? START : START + 100 * MINUTE)).toBe(0)
  })

  it('looks at a change of the screen, but not at each one', () => {
    const played = live(10, () => ({ screenChanged: true })).filter(entry => entry.action === 'glance')

    expect(played.length).toBeGreaterThanOrEqual(2)
    expect(played.length).toBeLessThanOrEqual(4)
  })

  it('waits as after an action when the model cannot play one', () => {
    const random = seeded()
    let state: IdleLifeState = createIdleLifeState(START)
    let tries = 0
    for (let now = START; now < START + 10 * MINUTE; now += 1000) {
      const step = stepIdleLife(state, situation(now, { ownerAway: true }), random)
      state = step.state
      if (step.command?.kind === 'play') {
        tries++
        state = startedIdleAction(state, step.command.action, undefined, now, 'normal', random)
      }
    }

    expect(tries).toBeLessThan(120)
    expect(state.current).toBeUndefined()
  })
})
