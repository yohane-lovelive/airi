/** The times of the daily rhythm: when the owner counts as away, back, or new to the day. */
export const OWNER_PRESENCE_LIMITS = {
  /** No input for this long makes the owner away. */
  awayAfterMs: 10 * 60_000,
  /** A return after this long away gets a welcome back. */
  welcomeBackAfterMs: 30 * 60_000,
  /** The runner reads the idle time this often. A due line waits for a pause of the owner, so the reading must be fresh. */
  pollMs: 2_000,
  /** The owner counts as busy for this time after the last input. */
  busyAfterInputMs: 4_000,
  /** A screen that moves for this long, while the owner gives no input, shows something that the owner watches. */
  watchingAfterMs: 30_000,
  /** The least screen activity of a video, from 0 to 1. A page that the owner reads stays far below it. */
  watchingActivity: 0.2,
  /** At app start, a conversation quiet for this long gets a greeting. */
  greetingAfterMs: 3 * 60 * 60_000,
  /** A greeting or a welcome back that cannot start within this time is dropped. It is about this moment only. */
  rhythmHoldMs: 2 * 60_000,
  /** No welcome back follows a greeting or a welcome back within this time. */
  rhythmGapMs: 10 * 60_000,
}

/**
 * Where the runner reads whether the owner is at the device. Each app gives its own source.
 *
 * - The desktop app reads the system idle time, and the screen lock and sleep events.
 * - The web app reads the input and the visibility of the page.
 */
export interface OwnerPresenceSource {
  /** Milliseconds since the last input of the owner. */
  idleMs: () => Promise<number>
  /** Calls `listener` when the owner surely left, for example at a screen lock. Returns a function that stops it. */
  onAway?: (listener: () => void) => () => void
}

/** Whether the owner is away. `awaySince` is the time of the last input before the owner left. */
export interface OwnerPresence {
  awaySince?: number
}

/** The desktop reads the idle time in whole seconds, so the last input can look this much newer than it is. */
const IDLE_READING_ERROR_MS = 2_000

/**
 * Applies one idle reading. A long idle time makes the owner away. An input after the start of the absence means that
 * the owner came back, and `returnedAfterMs` tells how long the owner was away. Right after a screen lock, the idle time
 * is still short, but no new input came, so the owner stays away.
 */
export function observePresence(presence: OwnerPresence, idleMs: number, now: number): { presence: OwnerPresence, returnedAfterMs?: number } {
  if (idleMs >= OWNER_PRESENCE_LIMITS.awayAfterMs)
    return { presence: { awaySince: presence.awaySince ?? now - idleMs } }
  if (presence.awaySince === undefined || now - idleMs <= presence.awaySince + IDLE_READING_ERROR_MS)
    return { presence }
  return { presence: {}, returnedAfterMs: Math.max(0, now - idleMs - presence.awaySince) }
}

/**
 * Follows whether the owner watches something that plays: the screen moves, and no input comes. Returns the start of
 * the watching, or undefined. A short calm scene of a video does not end it, only an input does.
 *
 * @example
 * observeWatching(undefined, { activity: 0.6, idleMs: 40_000, now: 100_000 })
 * // => 60_000
 */
export function observeWatching(since: number | undefined, reading: { activity: number, idleMs: number, now: number }): number | undefined {
  if (reading.idleMs < OWNER_PRESENCE_LIMITS.busyAfterInputMs)
    return undefined
  if (since !== undefined)
    return since
  return reading.activity >= OWNER_PRESENCE_LIMITS.watchingActivity ? reading.now - reading.idleMs : undefined
}

/** Whether the owner watched for long enough at `now` to count as watching. */
export function isWatching(since: number | undefined, now: number) {
  return since !== undefined && now - since >= OWNER_PRESENCE_LIMITS.watchingAfterMs
}

/** Marks the owner away now, for example at a screen lock. An earlier start of the absence stays. */
export function markAway(presence: OwnerPresence, now: number): OwnerPresence {
  return { awaySince: presence.awaySince ?? now }
}

/** Whether the app start gets a greeting: the open conversation is new, or quiet for a long time. */
export function shouldGreet(lastMessageAt: number | undefined, now: number) {
  return lastMessageAt === undefined || now - lastMessageAt >= OWNER_PRESENCE_LIMITS.greetingAfterMs
}
