import { dayPartOf } from './initiative'

/**
 * What the character does with her body while nobody talks. A renderer owns the motion of each one.
 *
 * `glance`, `peek`, `wake`, and `wave` are reactions to the owner. She chooses the others herself.
 */
export type IdleLifeAction
  = | 'stretch' | 'yawn' | 'look-around' | 'tilt-head' | 'cross-arms'
    | 'read' | 'phone' | 'hands-behind' | 'hum' | 'doze'
    | 'glance' | 'peek' | 'wake' | 'wave'

/** How often she does something. The pause between two actions grows or shrinks with it. */
export type IdleLifePace = 'calm' | 'normal' | 'lively'

export const IDLE_LIFE_LIMITS = {
  /** The pause between the end of an action and the next one, at the normal pace. */
  pauseMs: { min: 20_000, max: 60_000 },
  pauseFactor: { calm: 2.5, normal: 1, lively: 0.4 } satisfies Record<IdleLifePace, number>,
  /** After speech or a mission, she stands for this long before she does something. */
  settleMs: 6_000,
  /** The newest actions do not come again. */
  noRepeatCount: 3,
  /** One sleep while the owner is away. She yawns before it, and sleeps on after a short pause. */
  sleepSeconds: 600,
  sleepPauseMs: 3_000,
  /** The owner who uses the device for this long without a break gets a worried look, and another one after the same time. */
  longWorkMs: 60 * 60_000,
  /** Beside an owner who works for this long already, she rather reads than hums. */
  companyMs: 10 * 60_000,
  /** The owner without input for this long took a break, so the work time starts again. */
  breakMs: 5 * 60_000,
  /** She looks at a change of the screen this often at most. */
  glanceGapMs: 3 * 60_000,
} as const

export interface IdleLifeState {
  readonly current?: { readonly action: IdleLifeAction, readonly until: number }
  /** When she chooses the next action. */
  readonly nextAt: number
  /** An action that must follow the current one, for example the wave after she wakes. */
  readonly followUp?: IdleLifeAction
  /** The newest actions, newest last. */
  readonly recent: readonly IdleLifeAction[]
  /** Whether the owner was away at the last step. */
  readonly ownerAway: boolean
  readonly lastPeekAt?: number
  readonly lastGlanceAt?: number
}

export interface IdleLifeSituation {
  now: number
  /** Minutes since midnight in the time zone of the owner. */
  localMinutes: number
  /** She speaks, thinks, or listens, or a commentary runs. Speech and commentary move the body themselves. */
  busy: boolean
  ownerAway: boolean
  /** Since when the owner uses the device without a break. Undefined while the owner is away. */
  workingSince?: number
  /** They watch a video together, so she keeps her eyes on it. */
  watching: boolean
  /** The app in front or the scene on the screen changed since the last step. */
  screenChanged: boolean
  /** 0 to 1. */
  energy: number
  /** -1 to 1. */
  mood: number
}

/** What the renderer must do now. */
export type IdleLifeCommand
  = | { kind: 'play', action: IdleLifeAction, /** How long a pastime goes on. A short action has its own length. */ seconds: number }
    | { kind: 'stop' }

export function createIdleLifeState(now: number): IdleLifeState {
  return { nextAt: now + IDLE_LIFE_LIMITS.pauseMs.min, recent: [], ownerAway: false }
}

type ChosenAction = Exclude<IdleLifeAction, 'glance' | 'peek' | 'wake' | 'wave'>

/** The range of the length of a pastime, in seconds. An action without one is short, and the renderer knows its length. */
const PASTIME_SECONDS: Partial<Record<ChosenAction, readonly [min: number, max: number]>> = {
  'read': [40, 110],
  'phone': [25, 70],
  'hands-behind': [9, 22],
  'hum': [8, 18],
  'doze': [30, 80],
}

/** A pastime that takes her eyes from a video. */
const LOOKS_ELSEWHERE: readonly ChosenAction[] = ['read', 'phone', 'hum', 'doze', 'look-around']

/** How much she feels like each action now. The time of day, the energy, the mood, and the work of the owner change it. */
function wishes({ localMinutes, energy, mood, now, workingSince }: IdleLifeSituation): Record<ChosenAction, number> {
  const part = dayPartOf(localMinutes)
  const late = part === 'night'
  const tired = 1 - energy
  const cheerful = Math.max(0, mood)
  const besideWork = workingSince !== undefined && now - workingSince >= IDLE_LIFE_LIMITS.companyMs
  return {
    'stretch': part === 'morning' ? 2 : 1,
    'yawn': (late ? 2 : part === 'morning' ? 0.8 : 0.2) + tired,
    'look-around': 1.2,
    'tilt-head': 0.5,
    'cross-arms': 0.5,
    'read': (late ? 0.6 : 1.2) * (besideWork ? 2 : 1),
    'phone': 0.8,
    'hands-behind': 0.8 + cheerful,
    'hum': ((late ? 0.2 : 0.6) + 2 * cheerful) * (besideWork ? 0.5 : 1),
    'doze': late ? 1.2 + tired : Math.max(0, tired - 0.4),
  }
}

function between(range: readonly [min: number, max: number], random: () => number) {
  return range[0] + random() * (range[1] - range[0])
}

function choose(state: IdleLifeState, situation: IdleLifeSituation, random: () => number): ChosenAction {
  const candidates = (Object.entries(wishes(situation)) as [ChosenAction, number][]).filter(([action]) =>
    !state.recent.includes(action) && (!situation.watching || !LOOKS_ELSEWHERE.includes(action)))
  let left = random() * candidates.reduce((sum, [, wish]) => sum + wish, 0)
  return (candidates.find(([, wish]) => (left -= wish) < 0) ?? candidates[0])[0]
}

/**
 * Decides what the character does without words, once each second. It calls no model.
 *
 * - While the owner is there, she does something small now and then, and never one of the last three actions again.
 * - While the owner is away, she yawns and sleeps. When the owner comes back, she wakes and waves.
 * - After an hour of work without a break, she leans forward and looks worried.
 * - Speech, thought, and a commentary stop her, because they move the body themselves.
 *
 * The renderer tells the length of each action with {@link startedIdleAction}, because it owns the motion.
 */
export function stepIdleLife(state: IdleLifeState, situation: IdleLifeSituation, random: () => number): { state: IdleLifeState, command?: IdleLifeCommand } {
  const { now, ownerAway } = situation
  const cameBack = state.ownerAway && !ownerAway
  const slept = state.current?.action === 'doze'
  // She gets sleepy as soon as the owner is away, and does not wait for the pause of her last action.
  const next: IdleLifeState = { ...state, ownerAway, nextAt: ownerAway && !state.ownerAway ? Math.min(state.nextAt, now) : state.nextAt }

  if (situation.busy) {
    // A wave after the return can wait for the end of a line. A welcome back starts such a line.
    const settled = { ...next, current: undefined, followUp: cameBack ? 'wave' as const : state.followUp, nextAt: now + IDLE_LIFE_LIMITS.settleMs }
    return { state: settled, ...(state.current && now < state.current.until ? { command: { kind: 'stop' } } : {}) }
  }

  if (cameBack)
    return slept ? play({ ...next, followUp: 'wave' }, 'wake') : play({ ...next, followUp: undefined }, 'wave')
  if (state.current && now < state.current.until)
    return { state: next }
  if (state.followUp)
    return play({ ...next, followUp: undefined }, state.followUp)

  if (ownerAway) {
    if (now < next.nextAt)
      return { state: next }
    return state.recent.at(-1) === 'yawn' || slept ? play(next, 'doze', IDLE_LIFE_LIMITS.sleepSeconds) : play(next, 'yawn')
  }

  const workedMs = situation.workingSince === undefined ? 0 : now - Math.max(situation.workingSince, state.lastPeekAt ?? 0)
  if (workedMs >= IDLE_LIFE_LIMITS.longWorkMs)
    return play({ ...next, lastPeekAt: now }, 'peek')
  // A cut of a video is a change too, and she looks at the video already.
  if (situation.screenChanged && !situation.watching && now - (state.lastGlanceAt ?? 0) >= IDLE_LIFE_LIMITS.glanceGapMs)
    return play({ ...next, lastGlanceAt: now }, 'glance')
  if (now < state.nextAt)
    return { state: next }

  const action = choose(state, situation, random)
  const range = PASTIME_SECONDS[action]
  return play(next, action, range ? between(range, random) : 0)
}

function play(state: IdleLifeState, action: IdleLifeAction, seconds = 0): { state: IdleLifeState, command: IdleLifeCommand } {
  const recent = [...state.recent, action].slice(-IDLE_LIFE_LIMITS.noRepeatCount)
  return { state: { ...state, recent }, command: { kind: 'play', action, seconds } }
}

/**
 * Notes that the renderer started an action, and when it ends. The pause before the next one counts from that end.
 *
 * @param durationMs The length of the motion. Undefined when the model cannot play it. She then waits as after an action.
 */
export function startedIdleAction(state: IdleLifeState, action: IdleLifeAction, durationMs: number | undefined, now: number, pace: IdleLifePace, random: () => number): IdleLifeState {
  const until = now + (durationMs ?? 0)
  const { pauseMs, pauseFactor, sleepPauseMs } = IDLE_LIFE_LIMITS
  const pause = state.ownerAway && durationMs !== undefined ? sleepPauseMs : between([pauseMs.min, pauseMs.max], random) * pauseFactor[pace]
  return { ...state, current: durationMs === undefined ? undefined : { action, until }, nextAt: until + pause }
}
