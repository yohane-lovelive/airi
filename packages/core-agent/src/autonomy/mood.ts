import type { InitiativeTime } from './initiative'

/**
 * The mood of one character. It is plain data, and the host stores it, so it goes on after a restart.
 * Time changes it, so read it with {@link moodAt}.
 */
export interface MoodState {
  /** -1 quiet to 1 cheerful, at `at`: how she feels now. It comes back to the mood of these days within hours. */
  readonly feeling: number
  /** -1 to 1, at `at`: the mood of these days. The talks of a day move it a little, and it lasts for days. */
  readonly temper: number
  /** Epoch milliseconds of the last change. */
  readonly at: number
}

/** The mood at one moment. */
export type Mood = Pick<MoodState, 'feeling' | 'temper'>

/**
 * What moves the mood.
 *
 * - `owner-message`: the owner wrote or spoke to her.
 * - `felt`: she showed an emotion in a line, for example `happy`. Her own lines tell how a talk goes, so the mood needs
 *   no model call.
 */
export type MoodEvent
  = | { readonly type: 'owner-message' }
    | { readonly type: 'felt', readonly emotion: string, readonly intensity: number }

const MOOD_DYNAMICS = {
  feelingHalfLifeMs: 60 * 60_000,
  temperHalfLifeMs: 48 * 60 * 60_000,
  feelingPerOwnerMessage: 0.1,
  /** The share of the way to 1. A day of 30 messages moves a neutral temper to about 0.45. */
  temperPerOwnerMessage: 0.02,
  /** How much an emotion at full intensity moves the feeling. Another emotion moves nothing. */
  emotions: { happy: 0.12, curious: 0.04, sad: -0.12, angry: -0.1 } as Readonly<Record<string, number | undefined>>,
  /** The share of an emotion that stays for days. */
  temperShare: 0.15,
  /** Some days are livelier than others: each day moves her up to this much from the temper. */
  daySwing: 0.25,
} as const

/** Above this distance from 0, the mood shows. Below it, she is as always. */
const NOTICEABLE = 0.25
const STRONG = 0.6

export const NEUTRAL_MOOD: Mood = { feeling: 0, temper: 0 }

function clamp(value: number) {
  return Math.min(1, Math.max(-1, value))
}

function halving(elapsedMs: number, halfLifeMs: number) {
  return 0.5 ** (Math.max(0, elapsedMs) / halfLifeMs)
}

/** A number from -1 to 1 that is always the same for the same text. FNV-1a, with a last mix for texts of one length. */
function chanceOf(text: string) {
  let hash = 0x811C9DC5
  for (const character of text)
    hash = Math.imul(hash ^ character.codePointAt(0)!, 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2C1B3C6D)
  return ((hash ^ (hash >>> 13)) >>> 0) / 0xFFFFFFFF * 2 - 1
}

/**
 * The mood at `time`. Without a state, the character has no history, and only the day itself moves her.
 *
 * Time only brings the mood back to normal. So a character that waits for a long time gets calm, and never sad.
 *
 * @param characterId Each character has her own good days.
 */
export function moodAt(state: MoodState | undefined, time: Pick<InitiativeTime, 'now' | 'localDay'>, characterId: string): Mood {
  const elapsed = state ? time.now - state.at : 0
  const temper = (state?.temper ?? 0) * halving(elapsed, MOOD_DYNAMICS.temperHalfLifeMs)
  const today = clamp(temper + chanceOf(`${characterId}:${time.localDay}`) * MOOD_DYNAMICS.daySwing)
  return {
    feeling: today + ((state?.feeling ?? today) - today) * halving(elapsed, MOOD_DYNAMICS.feelingHalfLifeMs),
    temper,
  }
}

/** Applies one event, and returns the state to store. */
export function moveMood(state: MoodState | undefined, event: MoodEvent, time: Pick<InitiativeTime, 'now' | 'localDay'>, characterId: string): MoodState {
  const { feeling, temper } = moodAt(state, time, characterId)
  if (event.type === 'owner-message') {
    return {
      feeling: clamp(feeling + MOOD_DYNAMICS.feelingPerOwnerMessage),
      temper: temper + (1 - temper) * MOOD_DYNAMICS.temperPerOwnerMessage,
      at: time.now,
    }
  }
  const change = (MOOD_DYNAMICS.emotions[event.emotion] ?? 0) * Math.min(1, Math.max(0, event.intensity))
  return { feeling: clamp(feeling + change), temper: clamp(temper + change * MOOD_DYNAMICS.temperShare), at: time.now }
}

function feelingWords(feeling: number) {
  if (feeling >= STRONG)
    return 'very cheerful'
  if (feeling >= NOTICEABLE)
    return 'in a good mood'
  if (feeling <= -STRONG)
    return 'low'
  return feeling <= -NOTICEABLE ? 'a little quiet' : undefined
}

/**
 * What a reply knows about the mood. An ordinary mood gives no text, so it costs no tokens.
 *
 * @example
 * moodText({ feeling: 0.4, temper: 0 })
 * // => 'Your mood now: in a good mood. Let it color ...'
 */
export function moodText({ feeling, temper }: Mood): string | undefined {
  const now = feelingWords(feeling)
  const days = temper >= NOTICEABLE ? 'The last days were good.' : temper <= -NOTICEABLE ? 'The last days were a little heavy.' : undefined
  if (!now && !days)
    return undefined
  return [
    now ? `Your mood now: ${now}.` : 'Your mood now: as always.',
    days,
    'Let it color your words and your emotions a little, in your own character. Do not name it unless the owner asks, and never make the owner feel guilty for it.',
  ].filter(Boolean).join(' ')
}
