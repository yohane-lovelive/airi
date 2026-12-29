import type { SpeechType } from './speech-types'

import { merge } from '@moeru/std'

import { COMMENTARY_LIMITS } from './commentary'
import { drawSpeechType, RECENT_SPEECH_TYPE_COUNT } from './speech-types'

/**
 * How the character starts speech on its own.
 *
 * - `idle`: the character talks now and then. Events push it a little, and long quiet pushes it more.
 * - `commentary`: a commentary mission runs. Events push it hard, and the periodic interval is short.
 */
export type InitiativeMode = 'idle' | 'commentary'

/**
 * The time of one call. The host reads its clock once and passes all values, so a test can fix them.
 */
export interface InitiativeTime {
  /** Epoch milliseconds. All durations come from this value. */
  readonly now: number
  /** Minutes since local midnight, 0 to 1439. Quiet hours use it. */
  readonly localMinutes: number
  /** The local calendar day, for example `2026-10-29`. The daily turn budget starts again when it changes. */
  readonly localDay: string
}

/** Settings of one mode. */
export interface InitiativeModeOptions {
  /**
   * Quiet time of this length takes boredom to 1, which is the base threshold.
   * With no events and full energy, a turn comes near this interval.
   */
  boredomIntervalMs: number
  /**
   * The pressure that one event of salience 1 adds. 1 is the base threshold.
   * Salience counts squared, so many small screen changes add less pressure than one large change.
   */
  eventGain: number
  /** Event pressure halves in this time. */
  pressureHalfLifeMs: number
  /** No turn starts for this time after a turn ends. */
  refractoryMs: number
}

/** Settings of the initiative policy. Resolve them with {@link resolveInitiativeOptions}. */
export interface InitiativeOptions {
  modes: Record<InitiativeMode, InitiativeModeOptions>
  /**
   * Each cycle between turns multiplies the threshold by a random factor from `1 - thresholdJitter` to `1 + thresholdJitter`.
   * The gaps between turns vary this way.
   * @default 0.3
   */
  thresholdJitter: number
  /**
   * No turn starts for this time after an owner message. The reply to the owner comes first. A commentary waits less.
   * @default 30000
   */
  ownerGraceMs: number
  /**
   * No turn starts in this range of local minutes. A range can pass midnight, for example 1380 to 420.
   * Equal values or no range turn quiet hours off.
   * @default undefined
   */
  quietHours?: { startMinutes: number, endMinutes: number }
  /**
   * Epoch milliseconds. The owner asked for quiet, so no turn starts until this time.
   * @default undefined
   */
  quietUntil?: number
  /**
   * The maximum count of decision turns in one local day. Each turn is one model call, also when the model stays silent.
   * Only idle speech counts. A mission that the owner started, for example small talk or commentary, has its own limits.
   * @default 200
   */
  dailyTurnBudget: number
  /**
   * The owner started a mission that talks, for example small talk or commentary. Its turns do not count toward the
   * daily budget, and the budget does not hold them.
   * @default false
   */
  missionRunning: boolean
  /**
   * How many continuation turns can follow one another without an owner message. A line that ends with `continue`
   * after this count gets no continuation, and the timers take over.
   * @default 1
   */
  maxContinuations: number
  /**
   * The character talks on its own, and the owner only listens. Lines ask for no answer, so a line without one does
   * not slow the talk, and a line gets no follow-up turn. The pause between lines keeps the pace.
   * @default false
   */
  solo: boolean
  /**
   * After the model chooses silence, pressure and boredom keep this share.
   * Silence lowers the drive only in part, so the character tries again sooner than after speech.
   * @default 0.5
   */
  silentRetain: number
  /**
   * An event with this salience or more, after a decision, makes the speech of that decision stale.
   * @default 0.6
   */
  staleSalience: number
  /**
   * The share of turns that get no speech type hint. The model then picks freely.
   * @default 0.25
   */
  hintlessShare: number
}

/** Settings from the owner or a mission. Each missing value takes its default. */
export type InitiativeSettings = Partial<Omit<InitiativeOptions, 'modes'>> & {
  modes?: { [Mode in InitiativeMode]?: Partial<InitiativeModeOptions> }
}

/**
 * The defaults are conservative, because the feature is opt-in and each turn costs a model call.
 * Idle talk comes about every 15 minutes. Commentary talks about every 45 seconds and reacts fast to events.
 */
const DEFAULT_OPTIONS: InitiativeOptions = {
  modes: {
    idle: {
      boredomIntervalMs: 15 * 60_000,
      eventGain: 0.8,
      pressureHalfLifeMs: 60_000,
      refractoryMs: 90_000,
    },
    commentary: {
      boredomIntervalMs: 45_000,
      eventGain: 1.5,
      pressureHalfLifeMs: 20_000,
      refractoryMs: 6_000,
    },
  },
  thresholdJitter: 0.3,
  ownerGraceMs: 30_000,
  dailyTurnBudget: 200,
  missionRunning: false,
  maxContinuations: 1,
  solo: false,
  silentRetain: 0.5,
  staleSalience: 0.6,
  hintlessShare: 0.25,
}

/**
 * How the inner state changes with time and turns.
 * These values set the character's temperament, not owner settings, so they are not options.
 */
const INNER_DYNAMICS = {
  /** Lost energy halves in this time, so rest restores energy. */
  energyRecoveryHalfLifeMs: 20 * 60_000,
  /** Each spoken turn spends this much energy. */
  energyPerSpokenTurn: 0.12,
  /** Curiosity halves in this time. */
  curiosityHalfLifeMs: 10 * 60_000,
  /** An event of salience 1 raises curiosity by this much. */
  curiosityPerSalience: 0.3,
  /** Low energy multiplies the threshold by up to `1 + energyThresholdGain`. */
  energyThresholdGain: 0.5,
  /** Each open intention adds this much drive, so the character brings it up sooner. */
  drivePerIntention: 0.2,
  /** The drive from intentions stops here, so a list of intentions does not make the character talk all the time. */
  maxIntentionDrive: 0.4,
  /**
   * Each autonomous line without an owner reaction multiplies the idle interval by this step.
   * The owner's next message returns the interval to its setting.
   */
  unansweredIntervalStep: 1.3,
  /** The idle interval grows up to this multiple of its setting. */
  maxUnansweredIntervalFactor: 3,
  /**
   * Idle talk feels an event at full strength only after it was quiet for this share of its interval. Before, the event
   * counts in part. So events move a line to a good moment, and they do not add lines. Without this rule, a simulated
   * hour with a new web page each 25 seconds got 8 lines at an interval of 15 minutes, and now gets 4.
   */
  eventBoredomShare: 0.5,
  /** While the owner watches a video, the idle interval is this much longer. */
  watchingIntervalFactor: 2,
  /** An absence takes boredom down to this value at most, so the character does not talk the moment the owner is back. */
  awayBoredom: 0.5,
  /** At night, the threshold is this much higher, so the character talks less. */
  nightThresholdFactor: 1.5,
}

/** How idle talk waits for the owner. A mission of the owner does not wait. */
export const OWNER_ATTENTION_LIMITS = {
  /** A due line waits for a pause of the owner for this time at most. */
  maxBusyWaitMs: 2 * 60_000,
  /** The one nudge after an open question comes only when the owner wrote in this time. Later, the owner does something else. */
  conversationMs: 5 * 60_000,
} as const

/** A part of the local day. The notice names it, and the night changes the threshold and the speech types. */
export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night'

/**
 * The part of the day at a local time. The night runs from 22:00 to 05:00.
 *
 * @example
 * dayPartOf(23 * 60)
 * // => 'night'
 */
export function dayPartOf(localMinutes: number): DayPart {
  const hour = Math.floor(localMinutes / 60)
  if (hour >= 5 && hour < 11)
    return 'morning'
  if (hour >= 11 && hour < 17)
    return 'afternoon'
  if (hour >= 17 && hour < 22)
    return 'evening'
  return 'night'
}

/** The inner state of the character. Code updates it from time and events, and the speech type draw reads it. */
export interface InnerState {
  /** 0 to 1. Spoken turns spend it, and rest restores it. Low energy raises the threshold and favors quiet speech. */
  readonly energy: number
  /**
   * 0 and up. Quiet time raises it by 1 per boredom interval, with no upper limit, so quiet time alone always starts a turn in the end.
   * Speech and owner messages set it to 0. It is the boredom term of the drive.
   */
  readonly boredom: number
  /** 0 to 1. Events raise it, and it decays. High curiosity favors questions. */
  readonly curiosity: number
}

/**
 * A turn of the daily rhythm. It starts at a moment, not from the drive.
 *
 * - `greeting`: the owner opened the app.
 * - `welcome-back`: the owner came back after time away.
 */
export type InitiativeRhythm = 'greeting' | 'welcome-back'

/** Why a turn started: the largest part of the drive, or a turn of the daily rhythm. */
export type InitiativeTrigger = 'event' | 'boredom' | 'intention' | FollowUpKind | InitiativeRhythm

/**
 * What the model wants after its line, from a `<|NEXT ...|>` marker.
 *
 * - `continue`: it has more to say on the topic.
 * - `wait`: it asked the owner something or wants a reaction.
 * - `done`: the topic is complete.
 */
export type TurnNext = 'continue' | 'wait' | 'done'

/**
 * A turn that follows the last line.
 *
 * - `continuation`: the line said it had more, so the next point comes after a short pause.
 * - `follow-up`: the line waited for the owner, who did not answer, so one light nudge comes.
 */
export type FollowUpKind = 'continuation' | 'follow-up'

/** A follow-up turn that waits for its time. */
export interface FollowUp {
  readonly kind: FollowUpKind
  /** The pause after the speech of the last line ends, in milliseconds. */
  readonly delayMs: number
  /** Epoch milliseconds. A speech end moves it to the end plus `delayMs`. */
  readonly dueAt: number
}

/** The pauses of follow-up turns, in milliseconds from the end of the speech. */
export const FOLLOW_UP_LIMITS = {
  continuationPauseMs: { min: 3_000, max: 8_000 },
  ownerAnswerWaitMs: { min: 20_000, max: 40_000 },
} as const

/** A decided turn that waits for its result. */
export interface PendingTurn {
  readonly startedAt: number
  readonly trigger: InitiativeTrigger
  /** The hint for the model. Undefined in the hintless share of turns. */
  readonly speechType?: SpeechType
}

/**
 * The state of the initiative policy. It is plain data. The host keeps it in memory and replaces it with each result.
 * It is runtime state only. A restart begins with {@link createInitiativeState}.
 */
export interface InitiativeState {
  readonly mode: InitiativeMode
  /** Event pressure at `updatedAt`, in threshold units. */
  readonly pressure: number
  readonly inner: InnerState
  /** The time that pressure and inner state were last advanced to. */
  readonly updatedAt: number
  /** The threshold factor of the current cycle. Undefined until the next decision draws it. */
  readonly jitter?: number
  readonly refractoryUntil: number
  readonly lastOwnerAt?: number
  /** The time of the last event with `staleSalience` or more. */
  readonly lastSalientAt?: number
  readonly turn?: PendingTurn
  /** Speech types of the last spoken turns, newest last. */
  readonly recentTypes: readonly SpeechType[]
  /**
   * The count of autonomous lines since the last owner message. Each one makes the idle interval longer, because the
   * owner did not react.
   */
  readonly unanswered: number
  /** Since when a due line of idle talk waits for a pause of the owner. */
  readonly busySince?: number
  readonly budget: { readonly day: string, readonly turns: number }
  /** The turn that follows the last line, when the line asked for one. */
  readonly followUp?: FollowUp
  /** Continuation turns since the owner last wrote or since a line closed its topic. */
  readonly continuations: number
  /** A follow-up after a wait came since the last owner message, so another wait gets none. */
  readonly nudged: boolean
  /** A commentary started, and its first line did not come yet. Her answer to the request does not delay that line. */
  readonly opening?: boolean
}

/**
 * Something that changes the drive.
 *
 * - `perceived`: a detector saw something. `salience` is 0 to 1.
 * - `owner-message`: the owner sent text or finished speech.
 * - `character-spoke`: the character finished a reply that this policy did not start, for example a reply to the owner.
 * - `turn-finished`: the turn that the last decision started ended. `dropped` means that code dropped stale speech.
 * - `mode-changed`: a mission started or ended.
 */
export type InitiativeEvent
  = | { readonly type: 'perceived', readonly salience: number }
    | { readonly type: 'owner-message' }
    | { readonly type: 'character-spoke' }
    | { readonly type: 'turn-finished', readonly outcome: 'spoke' | 'silent' | 'dropped' | 'failed', readonly next?: TurnNext }
    | { readonly type: 'mode-changed', readonly mode: InitiativeMode }
    | { readonly type: 'speech-ended' }

/** What the host reports at each decision. These values come from other parts of the app and change at any time. */
export interface InitiativeHost {
  /** The owner types or speaks now. */
  readonly ownerActive: boolean
  /** Speech audio plays now. */
  readonly speechPlaying: boolean
  /** A chat turn that this policy did not start runs now, for example a reply to the owner. */
  readonly turnRunning: boolean
  /** The count of open intentions. They add drive. */
  readonly intentions: number
  /** -1 to 1, from `moodAt`. A good mood favors jokes. */
  readonly mood: number
  /**
   * A commentary runs, but the character cannot see what it comments on: its window is not in view now, or no image
   * can go to the model.
   */
  readonly commentaryBlind?: boolean
  /** The owner left the device. Nobody hears idle talk then. */
  readonly ownerAway?: boolean
  /** The owner uses the mouse or the keyboard at this moment. A due line of idle talk waits for a pause. */
  readonly ownerBusy?: boolean
  /** The owner watches something that plays, for example a video. Idle talk comes less often then. */
  readonly ownerWatching?: boolean
}

/**
 * Why no turn starts. The order is the check order: an earlier reason hides a later one.
 * Owner input comes first, because owner input always wins.
 */
export type InitiativeWaitReason
  = | 'owner-active'
    | 'speech-playing'
    | 'turn-running'
    | 'no-view'
    | 'owner-away'
    | 'quiet-hours'
    | 'owner-quiet'
    | 'daily-budget'
    | 'refractory'
    | 'below-threshold'
    | 'owner-busy'

/** The result of one decision. On `turn`, the host starts one model call and later reports `turn-finished`. */
export type InitiativeDecision
  = | { readonly kind: 'wait', readonly reason: InitiativeWaitReason }
    | {
      readonly kind: 'turn'
      readonly trigger: InitiativeTrigger
      /** The hint for the model. Undefined in the hintless share of turns. */
      readonly speechType?: SpeechType
      /** The drive and the threshold at the decision, for traces and evaluation. */
      readonly drive: number
      readonly threshold: number
    }

/**
 * Resolves settings into complete options. Each missing value takes its default.
 *
 * @example
 * resolveInitiativeOptions({ modes: { idle: { boredomIntervalMs: 600_000 } } }).modes.idle.boredomIntervalMs
 * // => 600000
 */
export function resolveInitiativeOptions(settings: InitiativeSettings = {}): InitiativeOptions {
  const { modes, ...rest } = settings
  return {
    ...merge(DEFAULT_OPTIONS, rest),
    modes: {
      idle: merge(DEFAULT_OPTIONS.modes.idle, modes?.idle),
      commentary: merge(DEFAULT_OPTIONS.modes.commentary, modes?.commentary),
    },
  }
}

/**
 * Reads the time values from a date in the local time zone of the runtime.
 *
 * @example
 * initiativeTimeFrom(new Date(2026, 9, 29, 7, 30))
 * // => { now: date.getTime(), localMinutes: 450, localDay: '2026-10-29' }
 */
export function initiativeTimeFrom(date: Date): InitiativeTime {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return {
    now: date.getTime(),
    localMinutes: date.getHours() * 60 + date.getMinutes(),
    localDay: `${date.getFullYear()}-${month}-${day}`,
  }
}

/** Creates the state at app start: rested, neutral, and not bored. */
export function createInitiativeState(time: InitiativeTime, mode: InitiativeMode = 'idle'): InitiativeState {
  return {
    mode,
    pressure: 0,
    inner: { energy: 1, boredom: 0, curiosity: 0 },
    updatedAt: time.now,
    refractoryUntil: time.now,
    recentTypes: [],
    unanswered: 0,
    budget: { day: time.localDay, turns: 0 },
    continuations: 0,
    nudged: false,
  }
}

/** Applies one event. It changes no time-based value other than the advance to `time`. */
export function observeInitiative(
  state: InitiativeState,
  event: InitiativeEvent,
  time: InitiativeTime,
  options: InitiativeOptions,
  random: () => number = () => 0.5,
): InitiativeState {
  const current = advance(state, time.now, options)

  switch (event.type) {
    case 'perceived': {
      const salience = clamp(event.salience, 0, 1)
      return {
        ...current,
        pressure: current.pressure + salience ** 2 * options.modes[current.mode].eventGain,
        inner: { ...current.inner, curiosity: Math.min(1, current.inner.curiosity + salience * INNER_DYNAMICS.curiosityPerSalience) },
        ...(salience >= options.staleSalience ? { lastSalientAt: time.now } : {}),
      }
    }
    case 'owner-message':
      // The owner gets a normal reply. Pressure from earlier events is old now, and the conversation is not quiet.
      // The owner answered, so no follow-up of the last line comes, and a later wait can nudge again.
      return {
        ...withoutFollowUp(current),
        pressure: 0,
        inner: { ...current.inner, boredom: 0 },
        lastOwnerAt: time.now,
        unanswered: 0,
        continuations: 0,
        nudged: false,
      }
    case 'character-spoke':
      return { ...withoutFollowUp(current), inner: { ...current.inner, boredom: current.opening ? current.inner.boredom : 0 } }
    case 'mode-changed':
      // A new commentary opens soon, so the owner does not wait a whole interval for its first line, or the long rest after
      // a line of idle talk.
      return event.mode === 'commentary'
        ? {
            ...withoutFollowUp(current),
            mode: event.mode,
            opening: true,
            refractoryUntil: Math.min(current.refractoryUntil, time.now + options.modes.commentary.refractoryMs),
            inner: { ...current.inner, boredom: Math.max(current.inner.boredom, COMMENTARY_LIMITS.openingBoredom) },
          }
        : { ...withoutFollowUp(current), mode: event.mode, opening: false }
    case 'turn-finished':
      return finishTurn(current, event, time.now, options, random)
    case 'speech-ended':
      return endSpeech(current, time.now, options)
  }
}

/**
 * Decides whether a turn starts now. The host calls it on a timer, for example each second.
 *
 * On `turn`, the returned state holds the pending turn and counts it in the daily budget.
 * No other turn starts until the host reports `turn-finished`.
 * The random source draws the threshold jitter and the speech type.
 */
export function decideInitiative(
  state: InitiativeState,
  host: InitiativeHost,
  time: InitiativeTime,
  random: () => number,
  options: InitiativeOptions,
): { state: InitiativeState, decision: InitiativeDecision } {
  let current = advance(state, time.now, options)
  if (current.budget.day !== time.localDay)
    current = { ...current, budget: { day: time.localDay, turns: 0 } }

  const reason = waitReason(current, host, time, options)
  // A follow-up skips the drive and the refractory time, because the last line asked for it. Every other gate holds.
  const followUp = current.followUp
  if (followUp && time.now >= followUp.dueAt && (!reason || reason === 'refractory')) {
    const { followUp: _done, ...rest } = current
    return {
      state: {
        ...rest,
        turn: { startedAt: time.now, trigger: followUp.kind },
        budget: countTurn(current.budget, options),
        ...(followUp.kind === 'follow-up' ? { nudged: true } : {}),
      },
      decision: { kind: 'turn', trigger: followUp.kind, drive: driveOf(current, host, options).total, threshold: thresholdOf(current.inner, current.jitter ?? 1, time, options) },
    }
  }
  if (reason === 'owner-away') {
    // The events of the empty room are old when the owner is back, and so is the wait for a pause.
    const { busySince: _old, ...rest } = current
    return {
      state: { ...rest, pressure: 0, inner: { ...current.inner, boredom: Math.min(current.inner.boredom, INNER_DYNAMICS.awayBoredom) } },
      decision: { kind: 'wait', reason },
    }
  }
  if (reason)
    return { state: current, decision: { kind: 'wait', reason } }

  // The jitter stays fixed for one cycle. A new draw at each check would make the result depend on how often the host checks.
  const jitter = current.jitter ?? 1 + (random() * 2 - 1) * options.thresholdJitter
  current = { ...current, jitter }

  const threshold = thresholdOf(current.inner, jitter, time, options)
  const { total: drive, pressure, boredom, intention: intentionDrive } = driveOf(current, host, options)
  const { busySince, ...notWaiting } = current
  if (drive < threshold)
    return { state: notWaiting, decision: { kind: 'wait', reason: 'below-threshold' } }
  if (waitsForPause(current, host, time.now, options))
    return { state: { ...current, busySince: busySince ?? time.now }, decision: { kind: 'wait', reason: 'owner-busy' } }

  const trigger = triggerOf(pressure, boredom, intentionDrive)
  const speechType = random() < options.hintlessShare
    ? undefined
    : drawSpeechType({ ...current.inner, mood: host.mood, eventShare: pressure / drive, recentTypes: current.recentTypes, night: dayPartOf(time.localMinutes) === 'night', noQuestions: options.solo }, random)

  const turn: PendingTurn = { startedAt: time.now, trigger, ...(speechType ? { speechType } : {}) }
  return {
    state: {
      ...notWaiting,
      turn,
      budget: countTurn(current.budget, options),
    },
    decision: { kind: 'turn', trigger, drive, threshold, ...(speechType ? { speechType } : {}) },
  }
}

/**
 * Starts a turn of the daily rhythm, for example a greeting when the owner opens the app.
 *
 * The drive and the threshold do not count, and the refractory time does not hold it. Every other gate holds, so owner
 * input, a quiet time, quiet hours, and the daily budget still win. On `wait`, the host can ask again soon.
 */
export function requestRhythmTurn(
  state: InitiativeState,
  rhythm: InitiativeRhythm,
  host: InitiativeHost,
  time: InitiativeTime,
  options: InitiativeOptions,
): { state: InitiativeState, decision: InitiativeDecision } {
  let current = advance(state, time.now, options)
  if (current.budget.day !== time.localDay)
    current = { ...current, budget: { day: time.localDay, turns: 0 } }

  const reason = waitReason(current, host, time, options)
  if (reason && reason !== 'refractory')
    return { state: current, decision: { kind: 'wait', reason } }

  return {
    state: { ...current, turn: { startedAt: time.now, trigger: rhythm }, budget: countTurn(current.budget, options) },
    decision: { kind: 'turn', trigger: rhythm, drive: driveOf(current, host, options).total, threshold: thresholdOf(current.inner, current.jitter ?? 1, time, options) },
  }
}

/** What the policy sees at one time, for an inspector. */
export interface InitiativeReadout {
  readonly mode: InitiativeMode
  /** Why no turn starts now. Undefined when the drive reaches the threshold and no gate holds. */
  readonly waitReason?: InitiativeWaitReason
  /** The drive and its parts. The total is their sum. */
  readonly drive: { readonly total: number, readonly pressure: number, readonly boredom: number, readonly intention: number }
  /** The threshold of the current cycle. Before the jitter is drawn, it uses a jitter of 1. */
  readonly threshold: number
  /** Whether the current cycle drew its jitter. The next decision draws it. */
  readonly jitterDrawn: boolean
  readonly inner: InnerState
  /** -1 to 1, from the host. */
  readonly mood: number
  /** Milliseconds until the refractory time ends. 0 when it ended. */
  readonly refractoryLeftMs: number
  /** Autonomous lines since the last owner message. */
  readonly unanswered: number
  /** The multiplier of the idle interval from {@link unansweredIntervalFactor}. */
  readonly intervalFactor: number
  readonly budget: { readonly turns: number, readonly limit: number }
  readonly recentTypes: readonly SpeechType[]
  readonly turn?: PendingTurn
  /** The follow-up that the last line asked for, and the milliseconds until it is due. */
  readonly followUp?: { readonly kind: FollowUpKind, readonly dueInMs: number }
  readonly continuations: number
}

/**
 * Reads what the policy sees at `time`, without a decision. It changes no state and draws no random value.
 * The values match what {@link decideInitiative} would use at the same time.
 */
export function initiativeReadout(state: InitiativeState, host: InitiativeHost, time: InitiativeTime, options: InitiativeOptions): InitiativeReadout {
  let current = advance(state, time.now, options)
  if (current.budget.day !== time.localDay)
    current = { ...current, budget: { day: time.localDay, turns: 0 } }

  const drive = driveOf(current, host, options)
  const threshold = thresholdOf(current.inner, current.jitter ?? 1, time, options)
  const reason = waitReason(current, host, time, options)
    ?? (drive.total < threshold ? 'below-threshold' : waitsForPause(current, host, time.now, options) ? 'owner-busy' : undefined)
  return {
    mode: current.mode,
    ...(reason ? { waitReason: reason } : {}),
    drive,
    threshold,
    jitterDrawn: current.jitter !== undefined,
    inner: current.inner,
    mood: host.mood,
    refractoryLeftMs: Math.max(0, current.refractoryUntil - time.now),
    unanswered: current.unanswered,
    intervalFactor: current.mode === 'idle' && !options.solo ? unansweredIntervalFactor(current.unanswered) : 1,
    budget: { turns: current.budget.turns, limit: options.dailyTurnBudget },
    recentTypes: current.recentTypes,
    ...(current.turn ? { turn: current.turn } : {}),
    ...(current.followUp ? { followUp: { kind: current.followUp.kind, dueInMs: Math.max(0, current.followUp.dueAt - time.now) } } : {}),
    continuations: current.continuations,
  }
}

/**
 * Tells whether the speech of the pending turn is stale. The host asks before playback.
 * Speech is stale when the owner is active or sent a message after the decision, or when a salient event came after it.
 * Owner input always wins, and a late line must not play after a newer event.
 */
export function isSpeechStale(state: InitiativeState, host: Pick<InitiativeHost, 'ownerActive'>): boolean {
  if (!state.turn)
    return false
  if (host.ownerActive)
    return true
  const { startedAt } = state.turn
  return (state.lastOwnerAt ?? -Infinity) > startedAt || (state.lastSalientAt ?? -Infinity) > startedAt
}

function waitReason(state: InitiativeState, host: InitiativeHost, time: InitiativeTime, options: InitiativeOptions): InitiativeWaitReason | undefined {
  const graceMs = state.mode === 'commentary' ? Math.min(options.ownerGraceMs, COMMENTARY_LIMITS.ownerGraceMs) : options.ownerGraceMs
  if (host.ownerActive || (state.lastOwnerAt !== undefined && time.now - state.lastOwnerAt < graceMs))
    return 'owner-active'
  if (host.speechPlaying)
    return 'speech-playing'
  if (host.turnRunning || state.turn)
    return 'turn-running'
  // ROOT CAUSE:
  // A live check on 2026-11-06 heard a commentary speak while another app was in front. The turn had no frames, and
  // the model made up what it could not see. A check on 2026-11-19 heard the same after the image budget ran out.
  if (host.commentaryBlind)
    return 'no-view'
  // Nobody hears idle talk in an empty room. A mission ends or goes on by its own rules.
  if (!options.missionRunning && host.ownerAway)
    return 'owner-away'
  // The owner started small talk or commentary, so the quiet hours stop idle talk only. A live check on 2026-11-05 found
  // a commentary that stayed silent after 23:00. A request for quiet with words still stops a mission below.
  if (!options.missionRunning && options.quietHours && inQuietHours(time.localMinutes, options.quietHours))
    return 'quiet-hours'
  if (options.quietUntil !== undefined && time.now < options.quietUntil)
    return 'owner-quiet'
  if (!options.missionRunning && state.budget.turns >= options.dailyTurnBudget)
    return 'daily-budget'
  if (time.now < state.refractoryUntil)
    return 'refractory'
  return undefined
}

/**
 * Whether a due line of idle talk waits, because the owner works at this moment. A person takes a remark better in a
 * pause than in the middle of a sentence. The wait has a limit, so an owner who never rests still hears the line.
 */
function waitsForPause(state: InitiativeState, host: InitiativeHost, now: number, options: InitiativeOptions) {
  if (!host.ownerBusy || options.missionRunning || state.mode !== 'idle')
    return false
  return state.busySince === undefined || now - state.busySince < OWNER_ATTENTION_LIMITS.maxBusyWaitMs
}

/** The follow-up that a spoken line asks for with its `NEXT` marker, inside the limits. */
function followUpAfter(state: InitiativeState, trigger: InitiativeTrigger, next: TurnNext | undefined, now: number, options: InitiativeOptions, random: () => number): Pick<InitiativeState, 'continuations'> & { followUp?: FollowUp } {
  // The owner did not answer the nudge either, so the talk rests. A mission of the owner goes on.
  if (options.solo || (trigger === 'follow-up' && !options.missionRunning))
    return { continuations: 0 }
  const pause = (range: { min: number, max: number }) => range.min + (range.max - range.min) * random()
  if (next === 'continue' && state.continuations < options.maxContinuations) {
    const delayMs = pause(FOLLOW_UP_LIMITS.continuationPauseMs)
    return { continuations: state.continuations + 1, followUp: { kind: 'continuation', delayMs, dueAt: now + delayMs } }
  }
  // A wait hands the talk to the owner, so it starts the count again, also when the one nudge is used up.
  if (next === 'wait') {
    // Outside of a mission, a nudge fits only a conversation that goes on. An owner who works did not ask for one.
    const inConversation = options.missionRunning || (state.lastOwnerAt !== undefined && now - state.lastOwnerAt < OWNER_ATTENTION_LIMITS.conversationMs)
    if (state.nudged || !inConversation)
      return { continuations: 0 }
    const delayMs = pause(FOLLOW_UP_LIMITS.ownerAnswerWaitMs)
    return { continuations: 0, followUp: { kind: 'follow-up', delayMs, dueAt: now + delayMs } }
  }
  // A closed topic starts the count again. A line without a marker keeps it, so a chain cannot grow by leaving it out.
  return { continuations: next === 'done' ? 0 : state.continuations }
}

/**
 * The speech of a line ended. The pause before the next turn counts from now, because a long line can play for longer
 * than the refractory time. A follow-up waits its pause from now as well.
 */
function endSpeech(state: InitiativeState, now: number, options: InitiativeOptions): InitiativeState {
  const refractoryUntil = Math.max(state.refractoryUntil, now + options.modes[state.mode].refractoryMs)
  if (!state.followUp)
    return { ...state, refractoryUntil }
  return { ...state, refractoryUntil, followUp: { ...state.followUp, dueAt: now + state.followUp.delayMs } }
}

function withoutFollowUp(state: InitiativeState): InitiativeState {
  const { followUp: _dropped, ...rest } = state
  return rest
}

/** The budget after one more turn. A turn of a mission does not count. */
function countTurn(budget: InitiativeState['budget'], options: InitiativeOptions): InitiativeState['budget'] {
  return options.missionRunning ? budget : { day: budget.day, turns: budget.turns + 1 }
}

function inQuietHours(minutes: number, range: { startMinutes: number, endMinutes: number }) {
  const { startMinutes, endMinutes } = range
  if (startMinutes === endMinutes)
    return false
  // A range that passes midnight, for example 23:00 to 07:00, holds the minutes after the start or before the end.
  if (startMinutes > endMinutes)
    return minutes >= startMinutes || minutes < endMinutes
  return minutes >= startMinutes && minutes < endMinutes
}

function finishTurn(
  state: InitiativeState,
  event: Extract<InitiativeEvent, { type: 'turn-finished' }>,
  now: number,
  options: InitiativeOptions,
  random: () => number,
): InitiativeState {
  // A result without a pending turn comes from a turn that an earlier state already closed. It changes nothing.
  if (!state.turn)
    return state

  const { turn, followUp: _old, ...rest } = state
  // Each closed turn begins a new cycle, so the next decision draws a new jitter.
  const closed: InitiativeState = { ...rest, jitter: undefined }
  const refractoryUntil = now + options.modes[state.mode].refractoryMs

  switch (event.outcome) {
    case 'spoke':
      return {
        ...closed,
        opening: false,
        pressure: 0,
        inner: { ...closed.inner, boredom: 0, energy: Math.max(0, closed.inner.energy - INNER_DYNAMICS.energyPerSpokenTurn) },
        refractoryUntil,
        recentTypes: turn.speechType ? [...closed.recentTypes, turn.speechType].slice(-RECENT_SPEECH_TYPE_COUNT) : closed.recentTypes,
        // The owner asked for solo talk or a commentary to listen to, so a line of them needs no answer.
        unanswered: options.solo || closed.mode === 'commentary' ? closed.unanswered : closed.unanswered + 1,
        ...followUpAfter(closed, turn.trigger, event.next, now, options, random),
      }
    case 'silent':
    case 'failed':
      // A failed call also waits the refractory time, so a broken provider does not get a call at each check.
      return {
        ...closed,
        pressure: closed.pressure * options.silentRetain,
        inner: { ...closed.inner, boredom: closed.inner.boredom * options.silentRetain },
        refractoryUntil,
      }
    case 'dropped':
      // A newer event or the owner made the speech stale. The newer cause keeps its pressure, and no refractory time
      // follows, so the character can react to the newer event at once.
      return closed
  }
}

/** Moves pressure and inner state forward to `now`. Time never moves back, so an earlier `now` changes nothing. */
function advance(state: InitiativeState, now: number, options: InitiativeOptions): InitiativeState {
  const elapsed = now - state.updatedAt
  if (elapsed <= 0)
    return state

  const mode = options.modes[state.mode]
  // Only idle talk slows down for lines without a reaction. The owner starts commentary, so it keeps its pace.
  const boredomIntervalMs = state.mode === 'idle' && !options.solo ? mode.boredomIntervalMs * unansweredIntervalFactor(state.unanswered) : mode.boredomIntervalMs
  const { energy, boredom, curiosity } = state.inner
  return {
    ...state,
    updatedAt: now,
    pressure: state.pressure * halving(elapsed, mode.pressureHalfLifeMs),
    inner: {
      energy: 1 - (1 - energy) * halving(elapsed, INNER_DYNAMICS.energyRecoveryHalfLifeMs),
      boredom: boredom + elapsed / boredomIntervalMs,
      curiosity: curiosity * halving(elapsed, INNER_DYNAMICS.curiosityHalfLifeMs),
    },
  }
}

/**
 * The multiplier of the idle interval after `unanswered` autonomous lines without an owner reaction.
 *
 * @example
 * unansweredIntervalFactor(0)
 * // => 1
 * unansweredIntervalFactor(2)
 * // => 1.69
 */
export function unansweredIntervalFactor(unanswered: number): number {
  return Math.min(INNER_DYNAMICS.maxUnansweredIntervalFactor, INNER_DYNAMICS.unansweredIntervalStep ** Math.max(0, unanswered))
}

/** Low energy and the night raise the threshold. */
/**
 * The drive that a turn needs. Low energy and the night raise it for idle talk.
 * The owner started a mission, for example small talk or commentary, so it keeps the pace of its settings. A live check
 * on 2026-11-04 found commentary lines 70 to 260 seconds apart at night, with a setting of 45 seconds.
 */
function thresholdOf(inner: InnerState, jitter: number, time: InitiativeTime, options: Pick<InitiativeOptions, 'missionRunning'>) {
  if (options.missionRunning)
    return jitter
  const energyFactor = 1 + (1 - inner.energy) * INNER_DYNAMICS.energyThresholdGain
  const nightFactor = dayPartOf(time.localMinutes) === 'night' ? INNER_DYNAMICS.nightThresholdFactor : 1
  return energyFactor * nightFactor * jitter
}

/** The drive and its parts. Intentions add a capped part. */
function driveOf(state: InitiativeState, host: InitiativeHost, options: Pick<InitiativeOptions, 'missionRunning'>) {
  const intention = Math.min(INNER_DYNAMICS.maxIntentionDrive, Math.max(0, host.intentions) * INNER_DYNAMICS.drivePerIntention)
  const idleTalk = state.mode === 'idle' && !options.missionRunning
  const boredom = idleTalk && host.ownerWatching ? state.inner.boredom / INNER_DYNAMICS.watchingIntervalFactor : state.inner.boredom
  const pressure = idleTalk ? state.pressure * Math.min(1, boredom / INNER_DYNAMICS.eventBoredomShare) : state.pressure
  return { total: pressure + boredom + intention, pressure, boredom, intention }
}

/** The trigger is the largest part of the drive. A tie goes to the event, then to boredom. */
function triggerOf(pressure: number, boredom: number, intentionDrive: number): InitiativeTrigger {
  if (pressure >= boredom && pressure >= intentionDrive)
    return 'event'
  return boredom >= intentionDrive ? 'boredom' : 'intention'
}

/** The share that remains after `elapsed` milliseconds of decay with the given half-life. */
function halving(elapsed: number, halfLifeMs: number) {
  return 0.5 ** (elapsed / halfLifeMs)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
