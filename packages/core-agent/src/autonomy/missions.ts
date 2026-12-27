import type { WatchRegion } from './watch'

import { formatTimePrefix } from '../messages/datetime-prefix'
import { WATCH_REGIONS } from './watch'

/**
 * The life of a mission instance.
 *
 * - `scheduled`: it waits for `nextRunAt`. A repeated reminder stays here after each run.
 * - `running`: small talk, screen talk, commentary, or a watch runs now.
 * - `done`: a reminder that runs once reached the owner, a running mission reached its time limit, or the condition of a
 *   watch held.
 * - `stopped`: the owner or the model stopped it, or a foreground mission ended early.
 * - `missed`: a reminder that runs once came due while the app was closed, longer ago than the age limit.
 */
export type MissionStatus = 'scheduled' | 'running' | 'done' | 'stopped' | 'missed'

/**
 * Why a mission ended.
 *
 * - `time`: a foreground mission reached its time limit.
 * - `owner`: the owner or the model stopped it.
 * - `away`: the owner left the device during small talk.
 * - `quiet`: the owner asked for quiet during a foreground mission.
 * - `target-closed`: the window of a screen talk, a commentary, or a watch closed.
 * - `condition`: the condition of a watch held, and the owner heard it.
 */
export type MissionEndReason = 'time' | 'owner' | 'away' | 'quiet' | 'target-closed' | 'condition'

/**
 * How a reminder repeats. Weekly days use `Date.getDay()` numbers: 0 is Sunday and 6 is Saturday.
 * An `interval` reminder runs each `minutes` after its first run.
 */
export type ReminderRepeat
  = | { readonly kind: 'once' }
    | { readonly kind: 'daily' }
    | { readonly kind: 'weekdays' }
    | { readonly kind: 'weekly', readonly days: readonly number[] }
    | { readonly kind: 'interval', readonly minutes: number }

/**
 * When the first run of a new reminder is.
 * - `at`: a local clock time, `YYYY-MM-DDTHH:mm`.
 * - `after`: minutes from the moment that code creates the reminder. The model does not count the time itself, so a
 *   request such as "in one minute" never lands in the past.
 */
export type ReminderStart
  = | { readonly kind: 'at', readonly at: string }
    | { readonly kind: 'after', readonly minutes: number }

/** A new reminder, as the model asks for it. */
export interface ReminderRequest {
  readonly text: string
  readonly start: ReminderStart
  readonly repeat: ReminderRepeat
}

/** The stored values of a `reminder` instance. */
export interface ReminderValues {
  /** What the character tells the owner, in the owner's words. The fallback speech reads it as it is. */
  readonly text: string
  /**
   * The local date and time of the first run, `YYYY-MM-DDTHH:mm`, without seconds. A daily, weekday, or weekly reminder
   * runs at this time of day. An interval reminder counts its runs from its exact first run.
   */
  readonly at: string
  readonly repeat: ReminderRepeat
}

/** A small-talk request, as the model asks for it. */
export interface SmallTalkRequest {
  /** How long the small talk runs. */
  readonly minutes: number
  /** The owner wants to listen, like to a radio, so the character talks on its own and asks for no answers. */
  readonly solo?: boolean
}

/** The stored values of a `small-talk` instance. */
export interface SmallTalkValues {
  readonly minutes: number
  /** Epoch milliseconds. The small talk ends at this time. */
  readonly endsAt: number
  /** The character talks on its own, like a radio host. */
  readonly solo?: true
}

/** A commentary request, as the model asks for it. */
export interface CommentaryRequest {
  /** The app of the window to watch. Empty for the app in front. */
  readonly app: string
  /** How long the commentary runs at most. */
  readonly minutes: number
}

/** The stored values of a `commentary` instance. */
export interface CommentaryValues {
  /** The app of the window that the commentary watches. */
  readonly app: string
  readonly minutes: number
  /** Epoch milliseconds. The commentary ends at this time, if the window is still open. */
  readonly endsAt: number
}

/** A screen-talk request, as the model asks for it. */
export interface ScreenTalkRequest {
  /** The app of the window to see. Empty for the app in front. */
  readonly app: string
  /** How long the screen talk runs at most. */
  readonly minutes: number
  /** The owner and the character watch a video together, so the character talks little. */
  readonly video?: boolean
}

/** The stored values of a `screen-talk` instance. */
export interface ScreenTalkValues {
  /** The app of the window that the character sees during the talk. */
  readonly app: string
  readonly minutes: number
  /** Epoch milliseconds. The screen talk ends at this time, if the window is still open. */
  readonly endsAt: number
  readonly video?: true
}

/** A watch request, as the model asks for it. */
export interface WatchRequest {
  /** What to wait for, in the owner's words, for example "HP is below half". */
  readonly condition: string
  /** The app of the window to watch. Empty for the app in front. */
  readonly app: string
  readonly region: WatchRegion
  /** How long the watch waits at most. */
  readonly minutes: number
}

/** The stored values of a `watch` instance. */
export interface WatchValues {
  readonly condition: string
  readonly app: string
  readonly region: WatchRegion
  readonly minutes: number
  /** Epoch milliseconds. The watch ends at this time, if the condition did not hold. */
  readonly endsAt: number
  /** Epoch milliseconds of the last check. */
  readonly lastCheckAt?: number
  /** What the last check saw, in a few words. */
  readonly lastSeen?: string
}

/** What every mission instance has, whatever its template. */
interface MissionBase {
  readonly id: string
  /** The owner conversation that gets the notice. */
  readonly sessionId: string
  readonly status: MissionStatus
  /** Epoch milliseconds of the next run. Undefined after the mission ends, and for a foreground mission. */
  readonly nextRunAt?: number
  readonly lastRunAt?: number
  /** Why the mission ended. Undefined while it is active, and for a reminder that ran or expired. */
  readonly endReason?: MissionEndReason
  readonly createdAt: number
  readonly updatedAt: number
}

/** A mission that tells the owner something at a time. */
export interface ReminderMission extends MissionBase {
  readonly template: 'reminder'
  readonly values: ReminderValues
}

/** A foreground mission: the character keeps the owner company and talks more often until a time limit. */
export interface SmallTalkMission extends MissionBase {
  readonly template: 'small-talk'
  readonly values: SmallTalkValues
}

/** A foreground mission: the character watches one window and comments on it in short lines. */
export interface CommentaryMission extends MissionBase {
  readonly template: 'commentary'
  readonly values: CommentaryValues
}

/**
 * A foreground mission: the character talks with the owner like small talk, and sees one window as one of the topics.
 * Commentary reacts to what happens on the screen instead.
 */
export interface ScreenTalkMission extends MissionBase {
  readonly template: 'screen-talk'
  readonly values: ScreenTalkValues
}

/** A background mission: code checks one region of a window, and the character speaks once when the condition holds. */
export interface WatchMission extends MissionBase {
  readonly template: 'watch'
  readonly values: WatchValues
}

/** One mission that the model created from the owner's words. The template tells the shape of its values. */
export type MissionInstance = ReminderMission | SmallTalkMission | ScreenTalkMission | CommentaryMission | WatchMission

/** A mission that runs until an end rule, with a time limit: small talk, screen talk, commentary, or a watch. */
export type RunningMission = SmallTalkMission | ScreenTalkMission | CommentaryMission | WatchMission

/** A mission that runs in the foreground with a voice. One runs at a time. */
export type ForegroundMission = SmallTalkMission | ScreenTalkMission | CommentaryMission

/** A template as the mission tools describe it to the model. */
export interface MissionTemplate {
  /** `watch-together` is the quiet kind of screen talk. Code starts a `screen-talk` instance with `video` for it. */
  readonly name: MissionInstance['template'] | 'watch-together'
  /** When the template fits. */
  readonly description: string
  /** The values that the model gives, in short form. */
  readonly values: string
}

/** The built-in templates. The mission tools list them in their description, so each entry stays short. */
export const MISSION_TEMPLATES: readonly MissionTemplate[] = [
  {
    name: 'reminder',
    description: 'Tell the owner something at a time that the owner asked for. You always speak when it is due. Message times have no seconds, so never count a clock time from them: use an "after" start for any time from now.',
    values: '{ "text": what to tell, in the owner\'s words, "start": { "kind": "after", "minutes": n } for a time from now, for example "in 1 minute" or "in 2 hours", or { "kind": "at", "at": local "YYYY-MM-DDTHH:mm" } only for a clock time that the owner names, for example "at 18:00", "repeat": { "kind": "once" | "daily" | "weekdays" } or { "kind": "weekly", "days": [0-6, 0 is Sunday] } or { "kind": "interval", "minutes": 15-1440 } }',
  },
  {
    name: 'small-talk',
    description: 'Keep the owner company and talk more often, when the owner asks for it, for example "talk with me for a while". With "solo", the character talks on its own like a radio host, when the owner wants to just listen, for example "keep talking by yourself". It ends at its time limit, when the owner leaves, or when the owner asks to stop or for quiet.',
    values: '{ "minutes": how long, 5-120, 30 when the owner names no time, "solo": true when the owner wants to just listen, otherwise false }',
  },
  {
    name: 'screen-talk',
    description: 'Talk with the owner while you see the window of one app, for example a game that the owner plays, when the owner asks to chat or talk while you see the screen. The screen is one topic among others, and you can talk about related or new things. You can search the web in it. It ends like a commentary.',
    values: '{ "app": the app of the window to see, "" for the app in front, "minutes": 5-180, 60 when the owner names no time }',
  },
  {
    name: 'watch-together',
    description: 'Watch a video, a film, or a stream together with the owner, when the owner asks to watch something with you, for example "let us watch this together". You see the window, react mostly with your face and body, and say only a few words now and then. It ends like a commentary.',
    values: '{ "app": the app of the window to see, "" for the app in front, "minutes": 5-180, 120 for a film, otherwise 60 when the owner names no time }',
  },
  {
    name: 'commentary',
    description: 'Watch the window of one app, for example a game or a video, and comment on what happens in short lines, when the owner asks for commentary or reactions. You see the screen only while a commentary or a screen talk runs. When the owner asks for commentary and none runs, start one, also after an earlier one ended. It follows the next window of the app, for example the next match. It ends at its time limit, or when the owner asks to stop or for quiet. It also ends when no window of the app is open for 5 minutes.',
    values: '{ "app": the app of the window to watch, "" for the app in front, "minutes": 5-180, 60 when the owner names no time }',
  },
  {
    name: 'watch',
    description: 'Watch one region of a window and tell the owner once when a condition holds, when the owner asks, for example "tell me when HP is below half". Code checks the region, and you speak when it holds. One watch runs at a time.',
    values: `{ "condition": what to wait for, in the owner's words, "app": the app of the window, "" for the app in front, "region": ${WATCH_REGIONS.map(region => `"${region}"`).join(' | ')}, "minutes": 5-360, 60 when the owner names no time }`,
  },
]

const MINUTE_MS = 60_000

/** Limits of a watch. */
export const WATCH_MISSION_LIMITS = {
  maxConditionLength: 200,
  minMinutes: 5,
  maxMinutes: 360,
  defaultMinutes: 60,
} as const

/** Limits of commentary. The pace comes from the commentary mode of the initiative policy. */
export const COMMENTARY_MISSION_LIMITS = {
  minMinutes: 5,
  maxMinutes: 180,
  defaultMinutes: 60,
} as const

/** Limits of screen talk. Its pace is the pace of small talk. */
export const SCREEN_TALK_LIMITS = {
  minMinutes: 5,
  maxMinutes: 180,
  defaultMinutes: 60,
} as const

/** Limits and pace of small talk. The initiative settings read the pace while small talk runs. */
export const SMALL_TALK_LIMITS = {
  minMinutes: 5,
  maxMinutes: 120,
  defaultMinutes: 30,
  /** While small talk runs, quiet time takes boredom to the threshold in this time. */
  boredomIntervalMs: 2 * MINUTE_MS,
  /** While small talk runs, no turn starts for this time after a turn ends. */
  refractoryMs: 45_000,
  /** The pause between lines of solo talk, from the end of the speech. */
  soloPauseMs: 10_000,
  /** While they watch a video together, she reacts less often. A cut of the video is a new scene, so the pause is longer too. */
  videoIntervalFactor: 2,
  videoRefractoryMs: 90_000,
} as const

/** Limits of a new reminder. */
const REMINDER_LIMITS = {
  /** A clock time in the current minute is still valid, so an `at` first run can be this much in the past. */
  pastSlackMs: MINUTE_MS,
  /** A reminder this far ahead is more likely a wrong date than a real request. */
  maxAheadMs: 366 * 24 * 60 * MINUTE_MS,
  maxTextLength: 200,
  /** A shorter interval makes the character talk too often. */
  minIntervalMinutes: 15,
  maxIntervalMinutes: 24 * 60,
}

/** How the leader sorts due runs. */
export interface MissionScheduleOptions {
  /**
   * A run that is late by this much or less is on time. The leader checks the clock each second, but a hidden web tab
   * can delay timers by up to one minute.
   * @default 120000
   */
  lateAfterMs: number
  /**
   * A run that is later than `lateAfterMs` and not later than this came due while the app was closed. The owner still
   * gets a notice. An older run only changes the state.
   * @default 86400000
   */
  missedAgeLimitMs: number
}

const DEFAULT_SCHEDULE_OPTIONS: MissionScheduleOptions = {
  lateAfterMs: 120_000,
  missedAgeLimitMs: 24 * 60 * 60_000,
}

/**
 * Reads a local date and time in the form `YYYY-MM-DDTHH:mm`. It refuses other forms and dates that do not exist.
 *
 * @example
 * parseLocalDateTime('2026-10-31T18:00')
 * // => new Date(2026, 9, 31, 18, 0).getTime()
 * parseLocalDateTime('2026-02-30T18:00')
 * // => undefined
 */
export function parseLocalDateTime(text: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text.trim())
  if (!match)
    return undefined
  const [year, month, day, hours, minutes] = match.slice(1).map(Number) as [number, number, number, number, number]
  const date = new Date(year, month - 1, day, hours, minutes)
  // `Date` rolls an invalid day or hour into the next unit, so a value that changed on the way in did not exist.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date.getHours() !== hours || date.getMinutes() !== minutes)
    return undefined
  return date.getTime()
}

/**
 * Writes epoch milliseconds as a local date and time in the form `YYYY-MM-DDTHH:mm`. Seconds are dropped.
 *
 * @example
 * formatLocalDateTime(new Date(2026, 9, 31, 18, 5, 30).getTime())
 * // => '2026-10-31T18:05'
 */
export function formatLocalDateTime(time: number) {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Creates a reminder from the request that the model gave. On a refusal, `reason` tells the model what to change.
 *
 * - An `after` start runs first at `now` plus the minutes, to the second. `at` keeps that time without seconds.
 * - The first run of a daily, weekday, or weekly reminder is the first matching day at or after the start.
 * - The first run of an interval reminder is the first step at or after the start.
 */
export function createReminder(input: { id: string, sessionId: string, request: ReminderRequest, now: number }): { ok: true, mission: ReminderMission } | { ok: false, reason: string } {
  const text = input.request.text.trim()
  if (!text)
    return { ok: false, reason: 'The reminder needs a text.' }
  if (text.length > REMINDER_LIMITS.maxTextLength)
    return { ok: false, reason: `The reminder text has more than ${REMINDER_LIMITS.maxTextLength} characters. Make it shorter.` }

  const repeat = normalizeRepeat(input.request.repeat)
  if (typeof repeat === 'string')
    return { ok: false, reason: repeat }

  const startAt = resolveStart(input.request.start, input.now)
  if (typeof startAt === 'string')
    return { ok: false, reason: startAt }

  const values: ReminderValues = { text, at: startAt.at, repeat }
  const firstRun = firstRunOf(values, startAt, input.now)
  if (firstRun === undefined || firstRun < input.now - REMINDER_LIMITS.pastSlackMs)
    return { ok: false, reason: 'The time is in the past. Use a future time.' }
  if (firstRun > input.now + REMINDER_LIMITS.maxAheadMs)
    return { ok: false, reason: 'The time is more than one year ahead.' }

  return {
    ok: true,
    mission: {
      id: input.id,
      template: 'reminder',
      values,
      sessionId: input.sessionId,
      status: 'scheduled',
      nextRunAt: firstRun,
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

/**
 * Sorts the scheduled runs that are due at `now`.
 *
 * - `due`: on time. Each one gets its own notice.
 * - `missed`: late, inside the age limit. They share one notice, so the character does not speak many times after a start.
 * - `expired`: older than the age limit. They get no notice.
 */
export function collectDueMissions(missions: readonly MissionInstance[], now: number, options: Partial<MissionScheduleOptions> = {}) {
  const { lateAfterMs, missedAgeLimitMs } = { ...DEFAULT_SCHEDULE_OPTIONS, ...options }
  const due: ReminderMission[] = []
  const missed: ReminderMission[] = []
  const expired: ReminderMission[] = []
  for (const mission of missions) {
    if (mission.template !== 'reminder' || mission.status !== 'scheduled' || mission.nextRunAt === undefined || mission.nextRunAt > now)
      continue
    const lateness = now - mission.nextRunAt
    if (lateness <= lateAfterMs)
      due.push(mission)
    else if (lateness <= missedAgeLimitMs)
      missed.push(mission)
    else
      expired.push(mission)
  }
  return { due, missed, expired }
}

/**
 * Moves a mission past its current run.
 * A repeated reminder takes its next run after `now`, so runs that the app missed while closed do not come one by one.
 * A reminder that runs once ends: `done` after delivery, `missed` when it expired without a notice.
 */
export function settleMissionRun(mission: ReminderMission, outcome: 'delivered' | 'expired', now: number): ReminderMission {
  const lastRunAt = outcome === 'delivered' ? now : mission.lastRunAt
  const nextRunAt = nextRunAfter(mission, now)
  if (nextRunAt !== undefined)
    return { ...mission, nextRunAt, lastRunAt, updatedAt: now }

  const { nextRunAt: _ended, ...rest } = mission
  return { ...rest, status: outcome === 'delivered' ? 'done' : 'missed', lastRunAt, updatedAt: now }
}

/**
 * Ends a mission. A mission that ended never runs again.
 * Small talk at its time limit is `done`. Every other end is `stopped`.
 */
export function stopMission(mission: MissionInstance, now: number, reason: MissionEndReason = 'owner'): MissionInstance {
  const { nextRunAt: _ended, ...rest } = mission
  return { ...rest, status: reason === 'time' || reason === 'condition' ? 'done' : 'stopped', endReason: reason, updatedAt: now }
}

/** Whether a mission is active: a reminder that waits, or a foreground mission that runs. */
export function isMissionActive(mission: MissionInstance): boolean {
  return mission.status === 'scheduled' || mission.status === 'running'
}

/**
 * Creates small talk from the request that the model gave. On a refusal, `reason` tells the model what to change.
 * One foreground mission runs at a time, so a second small talk is refused.
 *
 * @example
 * createSmallTalk({ id: 'a', sessionId: 's', request: { minutes: 30 }, now: 0, missions: [] })
 * // => { ok: true, mission: { template: 'small-talk', values: { minutes: 30, endsAt: 1800000 }, status: 'running', ... } }
 */
export function createSmallTalk(input: { id: string, sessionId: string, request: SmallTalkRequest, now: number, missions: readonly MissionInstance[] }): { ok: true, mission: SmallTalkMission } | { ok: false, reason: string } {
  const { minutes } = input.request
  const { minMinutes, maxMinutes } = SMALL_TALK_LIMITS
  if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > maxMinutes)
    return { ok: false, reason: `Small talk needs a whole number of minutes from ${minMinutes} to ${maxMinutes}.` }
  const running = activeForegroundMission(input.missions, input.now)
  if (running)
    return { ok: false, reason: alreadyRunsReason(running) }
  return {
    ok: true,
    mission: {
      id: input.id,
      template: 'small-talk',
      values: { minutes, endsAt: input.now + minutes * MINUTE_MS, ...(input.request.solo ? { solo: true as const } : {}) },
      sessionId: input.sessionId,
      status: 'running',
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

/**
 * Creates commentary from the request that the model gave. An empty app takes the app in front. On a refusal, `reason`
 * tells the model what to change. One foreground mission runs at a time.
 */
export function createCommentary(input: { id: string, sessionId: string, request: CommentaryRequest, appInFront?: string, now: number, missions: readonly MissionInstance[] }): { ok: true, mission: CommentaryMission } | { ok: false, reason: string } {
  const { minutes } = input.request
  const { minMinutes, maxMinutes } = COMMENTARY_MISSION_LIMITS
  if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > maxMinutes)
    return { ok: false, reason: `Commentary needs a whole number of minutes from ${minMinutes} to ${maxMinutes}.` }
  const app = input.request.app.trim() || input.appInFront?.trim() || ''
  if (!app)
    return { ok: false, reason: 'No app to watch. Ask the owner which app, or ask the owner to bring it to the front.' }
  const running = activeForegroundMission(input.missions, input.now)
  if (running)
    return { ok: false, reason: alreadyRunsReason(running) }
  return {
    ok: true,
    mission: {
      id: input.id,
      template: 'commentary',
      values: { app, minutes, endsAt: input.now + minutes * MINUTE_MS },
      sessionId: input.sessionId,
      status: 'running',
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

/**
 * Creates screen talk from the request that the model gave. An empty app takes the app in front. On a refusal, `reason`
 * tells the model what to change. One foreground mission runs at a time. With `video`, the character watches along quietly.
 *
 * @example
 * createScreenTalk({ id: 'a', sessionId: 's', request: { app: 'Game', minutes: 60 }, now: 0, missions: [] })
 * // => { ok: true, mission: { template: 'screen-talk', values: { app: 'Game', minutes: 60, endsAt: 3600000 }, status: 'running', ... } }
 */
export function createScreenTalk(input: { id: string, sessionId: string, request: ScreenTalkRequest, appInFront?: string, now: number, missions: readonly MissionInstance[] }): { ok: true, mission: ScreenTalkMission } | { ok: false, reason: string } {
  const { minutes } = input.request
  const { minMinutes, maxMinutes } = SCREEN_TALK_LIMITS
  if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > maxMinutes)
    return { ok: false, reason: `Screen talk needs a whole number of minutes from ${minMinutes} to ${maxMinutes}.` }
  const app = input.request.app.trim() || input.appInFront?.trim() || ''
  if (!app)
    return { ok: false, reason: 'No app to see. Ask the owner which app, or ask the owner to bring it to the front.' }
  const running = activeForegroundMission(input.missions, input.now)
  if (running)
    return { ok: false, reason: alreadyRunsReason(running) }
  return {
    ok: true,
    mission: {
      id: input.id,
      template: 'screen-talk',
      values: { app, minutes, endsAt: input.now + minutes * MINUTE_MS, ...(input.request.video ? { video: true as const } : {}) },
      sessionId: input.sessionId,
      status: 'running',
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

/** The refusal of a second foreground mission. */
function alreadyRunsReason(running: ForegroundMission) {
  const names = { 'small-talk': 'Small talk', 'screen-talk': 'Screen talk', 'commentary': 'Commentary' } as const
  return `${names[running.template]} already runs. Keep it, or stop it first.`
}

/** The foreground mission that runs at `now`. A mission past its time limit does not count, also before the runner ends it. */
export function activeForegroundMission(missions: readonly MissionInstance[], now: number): ForegroundMission | undefined {
  return missions.find((mission): mission is ForegroundMission => (mission.template === 'small-talk' || mission.template === 'screen-talk' || mission.template === 'commentary') && mission.status === 'running' && mission.values.endsAt > now)
}

/**
 * Creates a watch from the request that the model gave. An empty app takes the app in front. On a refusal, `reason`
 * tells the model what to change. One watch runs at a time.
 */
export function createWatch(input: { id: string, sessionId: string, request: WatchRequest, appInFront?: string, now: number, missions: readonly MissionInstance[] }): { ok: true, mission: WatchMission } | { ok: false, reason: string } {
  const condition = input.request.condition.trim().replace(/\s+/g, ' ')
  const { maxConditionLength, minMinutes, maxMinutes } = WATCH_MISSION_LIMITS
  if (!condition)
    return { ok: false, reason: 'The watch needs a condition.' }
  if (condition.length > maxConditionLength)
    return { ok: false, reason: `The condition has more than ${maxConditionLength} characters. Make it shorter.` }
  if (!WATCH_REGIONS.includes(input.request.region))
    return { ok: false, reason: `The region must be one of ${WATCH_REGIONS.join(', ')}.` }
  const { minutes } = input.request
  if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > maxMinutes)
    return { ok: false, reason: `A watch needs a whole number of minutes from ${minMinutes} to ${maxMinutes}.` }
  const app = input.request.app.trim() || input.appInFront?.trim() || ''
  if (!app)
    return { ok: false, reason: 'No app to watch. Ask the owner which app, or ask the owner to bring it to the front.' }
  if (activeWatch(input.missions, input.now))
    return { ok: false, reason: 'A watch already runs. Keep it, or stop it first.' }
  return {
    ok: true,
    mission: {
      id: input.id,
      template: 'watch',
      values: { condition, app, region: input.request.region, minutes, endsAt: input.now + minutes * MINUTE_MS },
      sessionId: input.sessionId,
      status: 'running',
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

/** The watch that runs at `now`, if any. */
export function activeWatch(missions: readonly MissionInstance[], now: number): WatchMission | undefined {
  return missions.find((mission): mission is WatchMission => mission.template === 'watch' && mission.status === 'running' && mission.values.endsAt > now)
}

/** Records one check of a watch: its time and what it saw. */
export function recordWatchCheck(mission: WatchMission, at: number, seen: string): WatchMission {
  return { ...mission, values: { ...mission.values, lastCheckAt: at, lastSeen: seen.trim().slice(0, 200) }, updatedAt: at }
}

/** The `mustSpeak` notice when the condition of a watch holds. */
export function watchNoticeText(mission: WatchMission, seen: string) {
  return `The watch that the owner asked for found its condition: "${mission.values.condition}". What the check saw: ${seen.trim() || 'it holds'}. Tell the owner now.`
}

/** The commentary that runs at `now`, if any. */
export function activeCommentary(missions: readonly MissionInstance[], now: number): CommentaryMission | undefined {
  const running = activeForegroundMission(missions, now)
  return running?.template === 'commentary' ? running : undefined
}

/** The screen talk that runs at `now`, if any. */
export function activeScreenTalk(missions: readonly MissionInstance[], now: number): ScreenTalkMission | undefined {
  const running = activeForegroundMission(missions, now)
  return running?.template === 'screen-talk' ? running : undefined
}

/** The running missions whose time limit passed at `now`. The runner ends each one with the reason `time`. */
export function runningPastLimit(missions: readonly MissionInstance[], now: number): RunningMission[] {
  return missions.filter((mission): mission is RunningMission => mission.template !== 'reminder' && mission.status === 'running' && mission.values.endsAt <= now)
}

/** The small talk that runs at `now`. Small talk past its time limit does not count, also before the runner ends it. */
export function activeSmallTalk(missions: readonly MissionInstance[], now: number): SmallTalkMission | undefined {
  return missions.find((mission): mission is SmallTalkMission => mission.template === 'small-talk' && mission.status === 'running' && mission.values.endsAt > now)
}

/** What happened to one notice: a reply with text was stored, no reply was stored, or the send failed. */
export type NoticeOutcome = 'spoke' | 'silent' | 'failed' | 'skipped'

/** Sends one `mustSpeak` notice to the owner conversation. The host binds it to the conversation. */
export type MustSpeakNotify = (notice: { source: string, text: string, reply?: string }) => Promise<NoticeOutcome>

/**
 * Makes sure that the owner hears a reminder, in this order:
 * 1. The notice asks the model to speak.
 * 2. If the reply was empty, the notice goes again one time. A failed call skips this try, because it fails again.
 * 3. If the reply is still empty, or the call failed, the character speaks the fixed text without a model call.
 *
 * Resolves to `spoke` when the model spoke, `fixed` when the fixed text played, and `unspoken` when nothing played.
 * On `unspoken`, the host shows the fixed text in another way, for example an operating system notification.
 */
export async function deliverReminder(notify: MustSpeakNotify, text: string, fixedText: string, source = 'mission:reminder'): Promise<'spoke' | 'fixed' | 'unspoken'> {
  let outcome = await notify({ source, text })
  if (outcome === 'silent')
    outcome = await notify({ source, text: `The owner has not heard this yet.\n${text}` })
  if (outcome === 'spoke')
    return 'spoke'

  const fixed = await notify({
    source: `${source}:fixed`,
    text: 'The model gave no reply, so the app spoke the reminder with a fixed text.',
    reply: fixedText,
  })
  return fixed === 'spoke' ? 'fixed' : 'unspoken'
}

/** The notice for one reminder that is due now. The `mustSpeak` notice option tells the model to speak. */
export function reminderNoticeText(mission: ReminderMission) {
  return `Reminder that the owner asked for, ${formatRun(mission)}: ${mission.values.text}`
}

/** One notice for all reminders that came due while the app was closed, oldest first. */
export function missedRemindersNoticeText(missions: readonly ReminderMission[]) {
  const lines = [...missions]
    .sort((left, right) => (left.nextRunAt ?? 0) - (right.nextRunAt ?? 0))
    .map(mission => `- ${formatRun(mission)}: ${mission.values.text}`)
  return [`The app was closed, so ${missions.length === 1 ? 'this reminder comes' : 'these reminders come'} late:`, ...lines].join('\n')
}

function formatRun(mission: ReminderMission) {
  // A due mission always has a run time. The creation time only labels a run that a caller passes after it ended.
  return `due ${formatTimePrefix(mission.nextRunAt ?? mission.createdAt).trim()}`
}

/** Checks the repeat. Resolves to the cleaned repeat, or to the reason for a refusal. */
function normalizeRepeat(repeat: ReminderRepeat): ReminderRepeat | string {
  if (repeat.kind === 'interval') {
    const { minIntervalMinutes: min, maxIntervalMinutes: max } = REMINDER_LIMITS
    if (!Number.isInteger(repeat.minutes) || repeat.minutes < min || repeat.minutes > max)
      return `An interval reminder needs a whole number of minutes from ${min} to ${max}.`
    return repeat
  }
  if (repeat.kind !== 'weekly')
    return repeat
  const days = [...new Set(repeat.days)].filter(day => Number.isInteger(day) && day >= 0 && day <= 6).sort((left, right) => left - right)
  return days.length ? { kind: 'weekly', days } : 'A weekly reminder needs at least one day from 0 to 6.'
}

/**
 * Finds the start time. Resolves to that time, or to the reason for a refusal.
 * `exact` marks an `after` start. Its time keeps the seconds, and `at` drops them.
 */
function resolveStart(start: ReminderStart, now: number): { at: string, time: number, exact: boolean } | string {
  if (start.kind === 'after') {
    if (!Number.isInteger(start.minutes) || start.minutes < 1)
      return 'The minutes from now must be a whole number of 1 or more.'
    const time = now + start.minutes * MINUTE_MS
    return { at: formatLocalDateTime(time), time, exact: true }
  }
  const time = parseLocalDateTime(start.at)
  if (time === undefined)
    return 'The time must be a real local date and time in the form YYYY-MM-DDTHH:mm.'
  return { at: start.at.trim(), time, exact: false }
}

function firstRunOf(values: ReminderValues, start: { time: number, exact: boolean }, now: number) {
  // An exact start runs at its own time when the repeat allows that day. A weekday or weekly reminder that starts on
  // another day runs first on its next allowed day, at the time of day of `at`.
  if (start.exact)
    return repeatsOn(values.repeat, new Date(start.time).getDay()) ? start.time : runAtOrAfter(values, start.time)
  // A repeated reminder whose first time has passed starts on its next run. A reminder that runs once has only its own time.
  return runAtOrAfter(values, values.repeat.kind === 'once' ? start.time : Math.max(start.time, now - REMINDER_LIMITS.pastSlackMs))
}

/** The first step of `minutes` after `anchor` that is at or after `from`. */
function stepAtOrAfter(anchor: number, minutes: number, from: number) {
  // An interval counts real time, so a daylight saving change moves the wall clock time of the runs.
  const step = minutes * MINUTE_MS
  return anchor + Math.max(0, Math.ceil((from - anchor) / step)) * step
}

function repeatsOn(repeat: ReminderRepeat, day: number) {
  switch (repeat.kind) {
    case 'once':
    case 'daily':
    case 'interval':
      return true
    case 'weekdays':
      return day >= 1 && day <= 5
    case 'weekly':
      return repeat.days.includes(day)
  }
}

/**
 * The first run at or after `from`. A daily, weekday, or weekly reminder runs at the time of day of `at`, on a day that
 * the repeat allows. An interval reminder runs on the steps from `at`.
 */
function runAtOrAfter(values: ReminderValues, from: number) {
  const start = parseLocalDateTime(values.at)
  if (start === undefined)
    return undefined
  if (values.repeat.kind === 'once')
    return start >= from ? start : undefined
  if (values.repeat.kind === 'interval')
    return stepAtOrAfter(start, values.repeat.minutes, from)

  const startDate = new Date(start)
  const candidate = new Date(Math.max(from, start))
  // Each candidate keeps the local time of day of `at`. `setDate` moves by calendar days, so a daylight saving change
  // keeps the same wall clock time.
  candidate.setHours(startDate.getHours(), startDate.getMinutes(), 0, 0)
  for (let offset = 0; offset <= 8; offset++) {
    if (candidate.getTime() >= from && candidate.getTime() >= start && repeatsOn(values.repeat, candidate.getDay()))
      return candidate.getTime()
    candidate.setDate(candidate.getDate() + 1)
  }
  return undefined
}

function nextRunAfter(mission: ReminderMission, after: number) {
  const { values } = mission
  if (values.repeat.kind === 'once')
    return undefined
  // Each run of an interval reminder is a whole number of intervals after the current one, so an exact first run keeps
  // its seconds.
  if (values.repeat.kind === 'interval' && mission.nextRunAt !== undefined)
    return stepAtOrAfter(mission.nextRunAt, values.repeat.minutes, after + 1)
  return runAtOrAfter(values, after + 1)
}
