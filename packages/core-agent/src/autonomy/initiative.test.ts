import type { InitiativeHost, InitiativeOptions, InitiativeState, InitiativeTime } from './initiative'

import { describe, expect, it } from 'vitest'

import {
  createInitiativeState,
  decideInitiative,
  initiativeReadout,
  initiativeTimeFrom,
  isSpeechStale,
  observeInitiative,
  OWNER_ATTENTION_LIMITS,
  requestRhythmTurn,
  resolveInitiativeOptions,
  unansweredIntervalFactor,
} from './initiative'

const START = Date.UTC(2026, 9, 29, 1, 0)
const IDLE: InitiativeHost = { ownerActive: false, speechPlaying: false, turnRunning: false, intentions: 0, mood: 0 }

/** The time `seconds` after the start, at 10:00 local time on one day. */
function at(seconds: number, localDay = '2026-10-29', localMinutes = 600): InitiativeTime {
  return { now: START + seconds * 1_000, localMinutes, localDay }
}

/** A random source that returns the values in order, then repeats the last one. */
function sequence(...values: number[]) {
  let index = 0
  return () => values[Math.min(index++, values.length - 1)]
}

/** A random source of 0.5: no threshold jitter, and every turn gets a hint. */
const middle = () => 0.5

/** Runs decisions each second from `from` to `to` seconds and returns the first turn. */
function firstTurn(state: InitiativeState, options: InitiativeOptions, from: number, to: number, random = middle) {
  let current = state
  for (let second = from; second <= to; second++) {
    const result = decideInitiative(current, IDLE, at(second), random, options)
    current = result.state
    if (result.decision.kind === 'turn')
      return { second, state: current, decision: result.decision }
  }
  return undefined
}

/** A state with a pending turn that started at `seconds`. */
function withTurn(options: InitiativeOptions, seconds = 900) {
  const result = decideInitiative(createInitiativeState(at(0)), IDLE, at(seconds), middle, options)
  expect(result.decision.kind).toBe('turn')
  return result.state
}

describe('initiative options', () => {
  it('keeps the defaults of the values that the settings omit', () => {
    const options = resolveInitiativeOptions({ modes: { idle: { boredomIntervalMs: 600_000 } }, dailyTurnBudget: 10 })

    expect(options.modes.idle.boredomIntervalMs).toBe(600_000)
    expect(options.modes.idle.refractoryMs).toBe(90_000)
    expect(options.modes.commentary.boredomIntervalMs).toBe(45_000)
    expect(options.dailyTurnBudget).toBe(10)
    expect(options.thresholdJitter).toBe(0.3)
  })

  it('reads local minutes and the local day from a date', () => {
    const time = initiativeTimeFrom(new Date(2026, 9, 29, 7, 30))

    expect(time.localMinutes).toBe(450)
    expect(time.localDay).toBe('2026-10-29')
  })
})

describe('speech pressure', () => {
  const options = resolveInitiativeOptions()

  // With no events, boredom alone starts a turn after one boredom interval at full energy and no jitter.
  it('starts a turn from boredom after one interval of quiet', () => {
    const turn = firstTurn(createInitiativeState(at(0)), options, 0, 1_000)

    // Boredom grows by small floating point steps, so the sum can reach 1 one check late.
    expect(turn?.second).toBeGreaterThanOrEqual(900)
    expect(turn?.second).toBeLessThanOrEqual(901)
    expect(turn?.decision.trigger).toBe('boredom')
  })

  // The lowest jitter draw multiplies the threshold by 0.7.
  // Two intentions add 0.4 drive, so boredom alone needs 0.6 of the interval.
  it('starts a turn sooner with open intentions, and names them as the trigger', () => {
    let state = createInitiativeState(at(0))
    let turn: { second: number, trigger: string } | undefined
    for (let second = 0; second <= 1_000 && !turn; second++) {
      const result = decideInitiative(state, { ...IDLE, intentions: 5 }, at(second), middle, options)
      state = result.state
      if (result.decision.kind === 'turn')
        turn = { second, trigger: result.decision.trigger }
    }

    expect(turn?.second).toBeGreaterThanOrEqual(540)
    expect(turn?.second).toBeLessThanOrEqual(541)
    expect(turn?.trigger).toBe('boredom')

    const fresh = decideInitiative(createInitiativeState(at(0)), { ...IDLE, intentions: 2 }, at(400), middle, resolveInitiativeOptions({ modes: { idle: { boredomIntervalMs: 2_000_000 } } }))
    expect(fresh.decision.kind).toBe('wait')
  })

  it('moves the turn time with the threshold jitter', () => {
    const turn = firstTurn(createInitiativeState(at(0)), options, 0, 1_000, () => 0)

    expect(turn?.second).toBeGreaterThanOrEqual(630)
    expect(turn?.second).toBeLessThanOrEqual(631)
  })

  it('keeps one jitter draw for the whole cycle', () => {
    const first = decideInitiative(createInitiativeState(at(0)), IDLE, at(1), () => 0, options)
    const second = decideInitiative(first.state, IDLE, at(2), () => 0.99, options)

    expect(first.state.jitter).toBeCloseTo(0.7)
    expect(second.state.jitter).toBeCloseTo(0.7)
  })

  it('halves event pressure in one half-life', () => {
    const state = observeInitiative(createInitiativeState(at(0)), { type: 'perceived', salience: 1 }, at(0), options)
    const later = decideInitiative(state, IDLE, at(60), middle, options)

    expect(state.pressure).toBeCloseTo(0.8)
    expect(later.state.pressure).toBeCloseTo(0.4)
  })

  // Many small screen changes must not keep the character talking about the screen.
  it('counts salience squared', () => {
    const small = observeInitiative(createInitiativeState(at(0)), { type: 'perceived', salience: 0.2 }, at(0), options)

    expect(small.pressure).toBeCloseTo(0.032)
  })

  it('starts an event turn when a salient event and some boredom pass the threshold', () => {
    const bored = decideInitiative(createInitiativeState(at(0)), IDLE, at(400), middle, options).state
    const state = observeInitiative(bored, { type: 'perceived', salience: 1 }, at(400), options)
    const result = decideInitiative(state, IDLE, at(400), middle, options)

    expect(result.decision.kind).toBe('turn')
    expect(result.decision.kind === 'turn' && result.decision.trigger).toBe('event')
  })

  // ROOT CAUSE:
  // Each app switch added its full pressure soon after a line. An owner who reads web pages got 8 lines in an hour at
  // an interval of 15 minutes.
  it('feels an event in part only while idle talk was quiet for a short time, and in full in a commentary', () => {
    const soon = observeInitiative(createInitiativeState(at(0)), { type: 'perceived', salience: 1 }, at(90), options)
    const commentary = observeInitiative(createInitiativeState(at(0), 'commentary'), { type: 'perceived', salience: 1 }, at(9), options)

    expect(initiativeReadout(soon, IDLE, at(90), options).drive.pressure).toBeCloseTo(0.8 * 0.2)
    expect(initiativeReadout(commentary, IDLE, at(9), options).drive.pressure).toBeCloseTo(1.5)
    // The owner asked for small talk, so an event counts in full there too.
    expect(initiativeReadout(soon, IDLE, at(90), { ...options, missionRunning: true }).drive.pressure).toBeCloseTo(0.8)
  })

  // A commentary mission talks often. Its boredom interval is 45 seconds.
  it('uses the settings of the current mode', () => {
    const turn = firstTurn(createInitiativeState(at(0), 'commentary'), options, 0, 100)

    expect(turn?.second).toBeGreaterThanOrEqual(45)
    expect(turn?.second).toBeLessThanOrEqual(46)
  })

  // ROOT CAUSE:
  // A new commentary started with no boredom, so a live check waited about 140 seconds for its first line.
  it('opens a new commentary after about a fifth of its interval', () => {
    const state = observeInitiative(createInitiativeState(at(0)), { type: 'mode-changed', mode: 'commentary' }, at(0), options)
    const turn = firstTurn(state, options, 0, 100)

    expect(turn?.second).toBeGreaterThanOrEqual(9)
    expect(turn?.second).toBeLessThanOrEqual(10)
  })

  // ROOT CAUSE:
  //
  // A line of idle talk has a rest of 90 seconds after it. A commentary that started then kept this rest, so a live
  // check waited 90 seconds for its first line.
  //
  // We fixed this with the rest of the new mode as the limit.
  it('opens a new commentary soon after a line of idle talk', () => {
    const spoken = observeInitiative(createInitiativeState(at(0)), { type: 'speech-ended' }, at(0), options)
    const commentary = observeInitiative(spoken, { type: 'mode-changed', mode: 'commentary' }, at(5), options)

    expect(spoken.refractoryUntil).toBe(at(90).now)
    expect(commentary.refractoryUntil).toBe(at(5).now + options.modes.commentary.refractoryMs)
    expect(firstTurn(commentary, options, 5, 100)?.second).toBeLessThanOrEqual(15)
    expect(observeInitiative(createInitiativeState(at(0)), { type: 'mode-changed', mode: 'commentary' }, at(0), options).refractoryUntil).toBe(at(0).now)
  })

  // ROOT CAUSE:
  //
  // She said that she starts the commentary, and this reply took the early start away. A live check then waited 20 more
  // seconds after the reply for the first line.
  //
  // We fixed this by keeping the early start until the first line.
  it('keeps the early start of a commentary while she answers the request', () => {
    const started = observeInitiative(createInitiativeState(at(0)), { type: 'mode-changed', mode: 'commentary' }, at(0), options)
    const answered = observeInitiative(observeInitiative(started, { type: 'character-spoke' }, at(1), options), { type: 'speech-ended' }, at(8), options)
    expect(firstTurn(answered, options, 8, 100)?.second).toBeLessThanOrEqual(15)

    const { state: running } = decideInitiative(answered, IDLE, at(15), middle, options)
    const spoken = observeInitiative(running, { type: 'turn-finished', outcome: 'spoke' }, at(20), options)
    expect(observeInitiative(spoken, { type: 'character-spoke' }, at(30), options).inner.boredom).toBe(0)
  })

  // An owner message gets a normal reply, so the conversation is not quiet and old pressure does not count.
  it('clears boredom and pressure on an owner message', () => {
    const busy = observeInitiative(createInitiativeState(at(0)), { type: 'perceived', salience: 1 }, at(600), options)
    const state = observeInitiative(busy, { type: 'owner-message' }, at(600), options)

    expect(state.pressure).toBe(0)
    expect(state.inner.boredom).toBe(0)
  })
})

describe('gates', () => {
  const options = resolveInitiativeOptions({ quietHours: { startMinutes: 23 * 60, endMinutes: 7 * 60 } })
  // An event of salience 0 only moves the state to the time. Boredom is then above any threshold.
  const bored = observeInitiative(createInitiativeState(at(0)), { type: 'perceived', salience: 0 }, at(2_000), options)

  // Owner input always wins, so it hides every other reason.
  it('checks owner input first', () => {
    const result = decideInitiative(bored, { ownerActive: true, speechPlaying: true, turnRunning: true, intentions: 0, mood: 0 }, at(2_000), middle, options)

    expect(result.decision).toEqual({ kind: 'wait', reason: 'owner-active' })
  })

  it('waits the grace time after an owner message', () => {
    const state = observeInitiative(bored, { type: 'owner-message' }, at(2_000), options)

    expect(decideInitiative(state, IDLE, at(2_029), middle, options).decision).toEqual({ kind: 'wait', reason: 'owner-active' })
    expect(decideInitiative(state, IDLE, at(2_030), middle, options).decision).toEqual({ kind: 'wait', reason: 'below-threshold' })
  })

  it('waits while speech plays or another turn runs', () => {
    expect(decideInitiative(bored, { ...IDLE, speechPlaying: true }, at(2_000), middle, options).decision).toEqual({ kind: 'wait', reason: 'speech-playing' })
    expect(decideInitiative(bored, { ...IDLE, turnRunning: true }, at(2_000), middle, options).decision).toEqual({ kind: 'wait', reason: 'turn-running' })
  })

  it('waits while a commentary cannot see its window, and starts when it can', () => {
    const bored = { ...createInitiativeState(at(0)), updatedAt: 0 }
    const later = at(3_600_000)

    expect(decideInitiative(bored, { ...IDLE, commentaryBlind: true }, later, middle, options).decision).toEqual({ kind: 'wait', reason: 'no-view' })
    expect(decideInitiative(bored, IDLE, later, middle, options).decision.kind).toBe('turn')
  })

  it('starts no second turn before the first one finishes', () => {
    const state = withTurn(options)

    expect(decideInitiative(state, IDLE, at(3_000), middle, options).decision).toEqual({ kind: 'wait', reason: 'turn-running' })
  })

  it('waits in quiet hours that pass midnight', () => {
    expect(decideInitiative(bored, IDLE, at(2_000, '2026-10-29', 23 * 60 + 30), middle, options).decision).toEqual({ kind: 'wait', reason: 'quiet-hours' })
    expect(decideInitiative(bored, IDLE, at(2_000, '2026-10-29', 6 * 60 + 59), middle, options).decision).toEqual({ kind: 'wait', reason: 'quiet-hours' })
    expect(decideInitiative(bored, IDLE, at(2_000, '2026-10-29', 7 * 60), middle, options).decision.kind).toBe('turn')
  })

  // ROOT CAUSE:
  // The quiet hours also stopped small talk and commentary that the owner started, so a live check after 23:00 heard
  // nothing. A request for quiet with words still stops a mission.
  it('lets a mission of the owner talk in quiet hours, but not through a request for quiet', () => {
    const mission = { ...options, missionRunning: true }
    const night = at(2_000, '2026-10-29', 23 * 60 + 30)

    expect(decideInitiative(bored, IDLE, night, middle, options).decision).toEqual({ kind: 'wait', reason: 'quiet-hours' })
    expect(decideInitiative(bored, IDLE, night, middle, mission).decision.kind).toBe('turn')
    expect(decideInitiative(bored, IDLE, night, middle, { ...mission, quietUntil: night.now + 60_000 }).decision).toEqual({ kind: 'wait', reason: 'owner-quiet' })
  })

  it('waits while the owner asked for quiet, and starts after the quiet time', () => {
    const quiet = resolveInitiativeOptions({ quietUntil: at(3_000).now })

    expect(decideInitiative(bored, IDLE, at(2_999), middle, quiet).decision).toEqual({ kind: 'wait', reason: 'owner-quiet' })
    expect(decideInitiative(bored, IDLE, at(3_000), middle, quiet).decision.kind).toBe('turn')
  })

  // Each decision turn is one model call, also when the model stays silent.
  it('stops at the daily turn budget and starts again on the next day', () => {
    const limited = resolveInitiativeOptions({ dailyTurnBudget: 1 })
    const spent = observeInitiative(withTurn(limited), { type: 'turn-finished', outcome: 'silent' }, at(901), limited)

    expect(decideInitiative(spent, IDLE, at(5_000), middle, limited).decision).toEqual({ kind: 'wait', reason: 'daily-budget' })
    expect(decideInitiative(spent, IDLE, at(5_000, '2026-10-30'), middle, limited).decision.kind).toBe('turn')
  })

  // The owner started small talk or commentary, so a long talk must not stop at the budget of idle speech.
  it('neither counts nor stops the turns of a mission that the owner started', () => {
    const limited = resolveInitiativeOptions({ dailyTurnBudget: 1 })
    const mission = { ...limited, missionRunning: true }
    const spent = observeInitiative(withTurn(limited), { type: 'turn-finished', outcome: 'silent' }, at(901), limited)

    const { state, decision } = decideInitiative(spent, IDLE, at(5_000), middle, mission)

    expect(decision.kind).toBe('turn')
    expect(state.budget.turns).toBe(spent.budget.turns)
  })
})

describe('turn results', () => {
  const options = resolveInitiativeOptions()

  it('rests after speech: no pressure, no boredom, less energy, and a refractory time', () => {
    const pending = withTurn(options)
    const state = observeInitiative(pending, { type: 'turn-finished', outcome: 'spoke' }, at(905), options)

    expect(state.turn).toBeUndefined()
    expect(state.pressure).toBe(0)
    expect(state.inner.boredom).toBe(0)
    expect(state.inner.energy).toBeLessThan(1)
    expect(state.refractoryUntil).toBe(at(995).now)
    expect(state.recentTypes).toEqual([pending.turn?.speechType])
  })

  // Silence lowers the drive only in part, so the character tries again sooner than after speech.
  it('keeps half of the drive after a silent choice', () => {
    const pending = withTurn(options)
    const state = observeInitiative(pending, { type: 'turn-finished', outcome: 'silent' }, at(900), options)

    expect(state.inner.boredom).toBeCloseTo(pending.inner.boredom / 2)
    expect(state.recentTypes).toEqual([])
    expect(state.refractoryUntil).toBe(at(990).now)
  })

  // The newer event that made the speech stale needs a reaction, so no refractory time follows.
  it('keeps the drive and adds no refractory time after a dropped turn', () => {
    const pending = withTurn(options)
    const state = observeInitiative(pending, { type: 'turn-finished', outcome: 'dropped' }, at(900), options)

    expect(state.inner.boredom).toBeCloseTo(pending.inner.boredom)
    expect(state.refractoryUntil).toBe(pending.refractoryUntil)
  })

  // The owner did not react to autonomous lines, so idle talk slows down. A reply returns the pace.
  it('makes the idle interval longer after each line without an owner reaction', () => {
    const spoke = observeInitiative(withTurn(options), { type: 'turn-finished', outcome: 'spoke' }, at(905), options)
    expect(spoke.unanswered).toBe(1)

    const afterQuiet = observeInitiative(spoke, { type: 'perceived', salience: 0 }, at(905 + 900), options)
    expect(afterQuiet.inner.boredom).toBeCloseTo(1 / unansweredIntervalFactor(1))

    const answered = observeInitiative(spoke, { type: 'owner-message' }, at(906), options)
    expect(answered.unanswered).toBe(0)
  })

  it('caps the interval factor of lines without a reaction', () => {
    expect(unansweredIntervalFactor(0)).toBe(1)
    expect(unansweredIntervalFactor(2)).toBeCloseTo(1.69)
    expect(unansweredIntervalFactor(20)).toBe(3)
  })

  // ROOT CAUSE:
  //
  // The owner asked for a commentary, and that message held the first line for the 30 seconds that idle talk waits.
  // Each word of the owner during a commentary did the same.
  //
  // We fixed this with a short wait in a commentary.
  it('goes on with a commentary soon after a message of the owner, but idle talk waits longer', () => {
    const waits = (mode: 'idle' | 'commentary', seconds: number) => {
      const state = { ...createInitiativeState(at(0), mode), lastOwnerAt: at(0).now, inner: { energy: 1, boredom: 5, curiosity: 0 } }
      return decideInitiative(state, IDLE, at(seconds), middle, options).decision
    }

    expect(waits('commentary', 5)).toEqual({ kind: 'wait', reason: 'owner-active' })
    expect(waits('commentary', 9).kind).toBe('turn')
    expect(waits('idle', 9)).toEqual({ kind: 'wait', reason: 'owner-active' })
  })

  // ROOT CAUSE:
  //
  // Each line of a commentary counted as a line without an answer. So the idle talk after a commentary came up to three
  // times slower, until the owner wrote something.
  //
  // We fixed this by counting only the lines outside of a commentary.
  it('does not slow the idle talk after a commentary for its lines', () => {
    const turn = { startedAt: at(0).now, trigger: 'boredom' as const }
    const commentary = { ...createInitiativeState(at(0), 'commentary'), unanswered: 1, turn }
    const idle = { ...createInitiativeState(at(0)), unanswered: 1, turn }

    expect(observeInitiative(commentary, { type: 'turn-finished', outcome: 'spoke' }, at(5), options).unanswered).toBe(1)
    expect(observeInitiative(idle, { type: 'turn-finished', outcome: 'spoke' }, at(5), options).unanswered).toBe(2)
  })

  it('keeps the pace of commentary after lines without a reaction', () => {
    const commentary = { ...createInitiativeState(at(0), 'commentary'), unanswered: 4 }
    const later = observeInitiative(commentary, { type: 'perceived', salience: 0 }, at(45), options)

    expect(later.inner.boredom).toBeCloseTo(1)
  })

  it('draws a new jitter for the next cycle', () => {
    const state = observeInitiative(withTurn(options), { type: 'turn-finished', outcome: 'spoke' }, at(905), options)

    expect(state.jitter).toBeUndefined()
  })

  it('ignores a result without a pending turn', () => {
    const state = createInitiativeState(at(0))

    expect(observeInitiative(state, { type: 'turn-finished', outcome: 'spoke' }, at(0), options)).toBe(state)
  })

  // The first draw is the jitter, and the second decides the hintless share.
  it('gives no hint in the hintless share of turns', () => {
    const quietLong = decideInitiative(createInitiativeState(at(0)), IDLE, at(2_000), sequence(0.5, 0.1, 0.5), options)

    expect(quietLong.decision.kind).toBe('turn')
    expect(quietLong.decision.kind === 'turn' && quietLong.decision.speechType).toBeUndefined()
    expect(quietLong.state.turn?.speechType).toBeUndefined()
  })
})

describe('attention of the owner', () => {
  const options = resolveInitiativeOptions()
  const due = decideInitiative(createInitiativeState(at(0)), { ...IDLE, ownerBusy: true }, at(1_000), middle, options)

  it('holds a due line while the owner types, and speaks in the pause', () => {
    expect(due.decision).toEqual({ kind: 'wait', reason: 'owner-busy' })
    expect(initiativeReadout(due.state, { ...IDLE, ownerBusy: true }, at(1_000), options).waitReason).toBe('owner-busy')
    const pause = decideInitiative(due.state, IDLE, at(1_010), middle, options)
    expect(pause.decision.kind).toBe('turn')
    expect(pause.state.busySince).toBeUndefined()
  })

  it('speaks after a limit when no pause comes', () => {
    const limit = OWNER_ATTENTION_LIMITS.maxBusyWaitMs / 1_000

    expect(decideInitiative(due.state, { ...IDLE, ownerBusy: true }, at(1_000 + limit - 1), middle, options).decision.kind).toBe('wait')
    expect(decideInitiative(due.state, { ...IDLE, ownerBusy: true }, at(1_000 + limit), middle, options).decision.kind).toBe('turn')
  })

  // The owner plays while the character talks about the game, so input is no reason to wait there.
  it('does not wait for a pause in a commentary or a mission', () => {
    const commentary = createInitiativeState(at(0), 'commentary')

    expect(decideInitiative(commentary, { ...IDLE, ownerBusy: true }, at(100), middle, options).decision.kind).toBe('turn')
    expect(decideInitiative(createInitiativeState(at(0)), { ...IDLE, ownerBusy: true }, at(1_000), middle, { ...options, missionRunning: true }).decision.kind).toBe('turn')
  })

  // ROOT CAUSE:
  // Idle talk went on in an empty room, and each line made the next interval longer. The owner came back to lines that
  // nobody heard, and to a character that was quiet for up to three intervals.
  it('stays quiet while the owner is away, and does not talk the moment the owner is back', () => {
    const away = decideInitiative(createInitiativeState(at(0)), { ...IDLE, ownerAway: true }, at(5_000), middle, options)

    expect(away.decision).toEqual({ kind: 'wait', reason: 'owner-away' })
    expect(away.state.unanswered).toBe(0)
    expect(decideInitiative(away.state, IDLE, at(5_001), middle, options).decision).toEqual({ kind: 'wait', reason: 'below-threshold' })
    expect(decideInitiative(createInitiativeState(at(0)), { ...IDLE, ownerAway: true }, at(5_000), middle, { ...options, missionRunning: true }).decision.kind).toBe('turn')
  })

  it('talks less often while the owner watches a video', () => {
    const watching = { ...IDLE, ownerWatching: true }

    expect(decideInitiative(createInitiativeState(at(0)), watching, at(1_000), middle, options).decision.kind).toBe('wait')
    expect(decideInitiative(createInitiativeState(at(0)), watching, at(1_801), middle, options).decision.kind).toBe('turn')
  })
})

describe('stale speech', () => {
  const options = resolveInitiativeOptions()

  it('is stale after a salient event that came after the decision', () => {
    const state = observeInitiative(withTurn(options), { type: 'perceived', salience: 0.9 }, at(902), options)

    expect(isSpeechStale(state, IDLE)).toBe(true)
  })

  it('is not stale after a small event', () => {
    const state = observeInitiative(withTurn(options), { type: 'perceived', salience: 0.3 }, at(902), options)

    expect(isSpeechStale(state, IDLE)).toBe(false)
  })

  it('is not stale for the event that caused the turn', () => {
    const bored = decideInitiative(createInitiativeState(at(0)), IDLE, at(400), middle, options).state
    const excited = observeInitiative(bored, { type: 'perceived', salience: 1 }, at(400), options)
    const decided = decideInitiative(excited, IDLE, at(401), middle, options)

    expect(decided.decision.kind).toBe('turn')
    expect(isSpeechStale(decided.state, IDLE)).toBe(false)
  })

  // Owner input always wins over the character's own speech.
  it('is stale when the owner is active or sent a message', () => {
    const pending = withTurn(options)

    expect(isSpeechStale(pending, { ownerActive: true })).toBe(true)
    expect(isSpeechStale(observeInitiative(pending, { type: 'owner-message' }, at(901), options), IDLE)).toBe(true)
  })

  it('is never stale without a pending turn', () => {
    expect(isSpeechStale(createInitiativeState(at(0)), { ownerActive: true })).toBe(false)
  })
})

describe('readout', () => {
  const options = resolveInitiativeOptions()

  it('shows the drive parts and the threshold before the jitter is drawn', () => {
    const readout = initiativeReadout(createInitiativeState(at(0)), { ...IDLE, intentions: 1 }, at(450), options)

    expect(readout.waitReason).toBe('below-threshold')
    expect(readout.drive.boredom).toBeCloseTo(0.5)
    expect(readout.drive.intention).toBeCloseTo(0.2)
    expect(readout.drive.total).toBeCloseTo(0.7)
    expect(readout.threshold).toBe(1)
    expect(readout.jitterDrawn).toBe(false)
  })

  // The inspector must show the same values that the next decision uses.
  it('matches the drive and the threshold of the decision at the same time', () => {
    const result = decideInitiative(createInitiativeState(at(0)), IDLE, at(900), sequence(0.1, 0.5), options)
    if (result.decision.kind !== 'turn')
      throw new Error('expected a turn')
    const readout = initiativeReadout(createInitiativeState(at(0)), IDLE, at(900), options)

    expect(readout.drive.total).toBeCloseTo(result.decision.drive)
    expect(readout.waitReason).toBeUndefined()
    expect(initiativeReadout(result.state, IDLE, at(900), options)).toMatchObject({ waitReason: 'turn-running', jitterDrawn: true, threshold: result.decision.threshold })
  })

  it('shows the gate, the refractory time, the budget, and the interval factor after a spoken line', () => {
    const spoke = observeInitiative(withTurn(options), { type: 'turn-finished', outcome: 'spoke' }, at(901), options)
    const readout = initiativeReadout(spoke, IDLE, at(911), options)

    expect(readout).toMatchObject({ waitReason: 'refractory', refractoryLeftMs: 80_000, unanswered: 1, budget: { turns: 1, limit: 200 } })
    expect(readout.intervalFactor).toBeCloseTo(1.3)
    expect(initiativeReadout(spoke, { ...IDLE, ownerActive: true }, at(911), options).waitReason).toBe('owner-active')
  })
})

describe('daily rhythm', () => {
  const options = resolveInitiativeOptions({ quietHours: { startMinutes: 23 * 60, endMinutes: 7 * 60 } })

  // A greeting comes when the owner opens the app, not when the drive is high enough.
  it('starts a greeting without drive, and counts it in the budget', () => {
    const result = requestRhythmTurn(createInitiativeState(at(0)), 'greeting', IDLE, at(1), options)

    expect(result.decision).toMatchObject({ kind: 'turn', trigger: 'greeting' })
    expect(result.state.turn?.trigger).toBe('greeting')
    expect(result.state.budget.turns).toBe(1)
  })

  it('starts a welcome back in the rest after a turn', () => {
    const spoke = observeInitiative(withTurn(options), { type: 'turn-finished', outcome: 'spoke' }, at(901), options)

    expect(requestRhythmTurn(spoke, 'welcome-back', IDLE, at(911), options).decision.kind).toBe('turn')
  })

  // Owner input, quiet times, and the budget still win over the rhythm.
  it('waits for owner input, quiet hours, a requested quiet time, and the budget', () => {
    const start = createInitiativeState(at(0))

    expect(requestRhythmTurn(start, 'greeting', { ...IDLE, ownerActive: true }, at(1), options).decision).toEqual({ kind: 'wait', reason: 'owner-active' })
    expect(requestRhythmTurn(start, 'greeting', IDLE, at(1, '2026-10-29', 23 * 60 + 30), options).decision).toEqual({ kind: 'wait', reason: 'quiet-hours' })
    expect(requestRhythmTurn(start, 'greeting', IDLE, at(1), { ...options, quietUntil: START + 60_000 }).decision).toEqual({ kind: 'wait', reason: 'owner-quiet' })
    expect(requestRhythmTurn(start, 'greeting', IDLE, at(1), { ...options, dailyTurnBudget: 0 }).decision).toEqual({ kind: 'wait', reason: 'daily-budget' })
  })

  it('raises the threshold at night', () => {
    const state = createInitiativeState(at(0))

    expect(initiativeReadout(state, IDLE, at(1, '2026-10-29', 23 * 60), resolveInitiativeOptions()).threshold).toBeCloseTo(1.5)
    expect(initiativeReadout(state, IDLE, at(1, '2026-10-29', 12 * 60), resolveInitiativeOptions()).threshold).toBeCloseTo(1)
  })

  // ROOT CAUSE:
  // The night and low energy also raised the threshold of commentary, so a live check heard lines 70 to 260 seconds
  // apart with a setting of 45 seconds. The owner started the mission, so it keeps its pace.
  it('keeps the pace of a mission at night and on low energy', () => {
    const tired = { ...createInitiativeState(at(0)), inner: { ...createInitiativeState(at(0)).inner, energy: 0.2 } }
    const night = at(1, '2026-10-29', 23 * 60)

    expect(initiativeReadout(tired, IDLE, night, resolveInitiativeOptions()).threshold).toBeGreaterThan(2)
    expect(initiativeReadout(tired, IDLE, night, resolveInitiativeOptions({ missionRunning: true })).threshold).toBeCloseTo(1)
  })
})

describe('a line after a nudge', () => {
  // ROOT CAUSE:
  //
  // The owner did not answer a question, and the nudge said that it had more. So a third line came seconds later, while
  // the owner worked.
  //
  // We fixed this by ending the chain at a nudge, except in a mission of the owner.
  it('does not come when the owner did not answer', () => {
    const nudge = { ...createInitiativeState(at(0)), nudged: true, turn: { startedAt: at(0).now, trigger: 'follow-up' as const } }
    const after = (options: ReturnType<typeof resolveInitiativeOptions>) =>
      observeInitiative(nudge, { type: 'turn-finished', outcome: 'spoke', next: 'continue' }, at(1), options, middle).followUp?.kind

    expect(after(resolveInitiativeOptions())).toBeUndefined()
    expect(after(resolveInitiativeOptions({ missionRunning: true }))).toBe('continuation')
  })
})

describe('solo talk', () => {
  const solo = resolveInitiativeOptions({ solo: true, missionRunning: true, modes: { idle: { boredomIntervalMs: 10_000, refractoryMs: 10_000 } } })
  const start = createInitiativeState(at(0))
  const spoke = (next: 'continue' | 'wait' | 'done') => {
    const { state } = decideInitiative(start, IDLE, at(20_000), middle, solo)
    return observeInitiative(state, { type: 'turn-finished', outcome: 'spoke', next }, at(21_000), solo, middle)
  }

  it('starts a line after its short pause', () => {
    expect(decideInitiative(start, IDLE, at(20_000), middle, solo).decision.kind).toBe('turn')
  })

  it('needs no answer: a line neither slows the talk nor schedules a follow-up', () => {
    for (const next of ['continue', 'wait', 'done'] as const) {
      const state = spoke(next)

      expect(state.unanswered).toBe(0)
      expect(state.followUp).toBeUndefined()
    }
  })

  it('stays out of the owner\'s way: a message and input still stop it', () => {
    expect(decideInitiative(start, { ...IDLE, ownerActive: true }, at(20_000), middle, solo).decision).toEqual({ kind: 'wait', reason: 'owner-active' })
  })
})
