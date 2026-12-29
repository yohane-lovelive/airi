import type { CommentaryRequest, MissionInstance, MissionTemplate, ReminderRepeat, ReminderRequest, ReminderStart, ScreenTalkRequest, SmallTalkRequest, WatchRequest } from '@proj-airi/core-agent'
import type { ExecutableTool, JSONSchema7 } from '@xsai/text'

import { COMMENTARY_MISSION_LIMITS, formatTimePrefix, isMissionActive, MISSION_TEMPLATES, SMALL_TALK_LIMITS, WATCH_MISSION_LIMITS, WATCH_REGIONS } from '@proj-airi/core-agent'
import { tool } from '@xsai/text'
import { array, boolean, description, integer, maxLength, maxValue, minLength, minValue, number, picklist, pipe, safeParse, strictObject, string, summarize, union } from 'valibot'
import { toJsonSchema } from 'xsschema'

export const START_MISSION_TOOL_NAME = 'builtIn_startMission'
export const LIST_MISSIONS_TOOL_NAME = 'builtIn_listMissions'
export const STOP_MISSION_TOOL_NAME = 'builtIn_stopMission'

// Strict function calling needs every property in `required`, in nested objects too. So `at`, `days`, and both
// `minutes` are always present, and the kind tells which of them count.
const reminderValues = strictObject({
  text: pipe(string(), minLength(1), maxLength(200), description('What to tell the owner, in the owner\'s words, for example "medicine time".')),
  start: strictObject({
    kind: pipe(picklist(['after', 'at']), description('"after" for any time from now, for example "in 1 minute" or "in 2 hours". "at" only for a clock time that the owner names, for example "at 18:00".')),
    at: pipe(string(), description('For "at" only: the local date and time that the owner named, YYYY-MM-DDTHH:mm. Otherwise an empty string.')),
    minutes: pipe(number(), integer(), minValue(0), description('For "after" only: the minutes from now, for example 120 for "in 2 hours". Code counts them from the real time to the second. Otherwise 0.')),
  }),
  repeat: strictObject({
    kind: picklist(['once', 'daily', 'weekdays', 'weekly', 'interval']),
    days: pipe(array(pipe(number(), integer(), minValue(0), maxValue(6))), description('For "weekly" only: the days, 0 is Sunday and 6 is Saturday. Otherwise an empty list.')),
    minutes: pipe(number(), integer(), minValue(0), description('For "interval" only: the minutes between runs, 15 to 1440. For example 60 for "every hour". Otherwise 0.')),
  }),
})
const smallTalkValues = strictObject({
  minutes: pipe(number(), integer(), description(`How long the small talk runs, ${SMALL_TALK_LIMITS.minMinutes} to ${SMALL_TALK_LIMITS.maxMinutes} minutes. ${SMALL_TALK_LIMITS.defaultMinutes} when the owner names no time.`)),
  solo: pipe(boolean(), description('True when the owner wants to just listen, and you talk on your own like a radio host. Otherwise false.')),
})
// Screen talk and watching together take the same values as commentary, so one shape serves them, and the template tells them apart.
// All have the same minutes, as `SCREEN_TALK_LIMITS` of core-agent says.
const commentaryValues = strictObject({
  app: pipe(string(), maxLength(120), description('The app of the window to watch or to see, as the owner names it. An empty string for the app in front.')),
  minutes: pipe(number(), integer(), description(`The longest time of the commentary or the screen talk, ${COMMENTARY_MISSION_LIMITS.minMinutes} to ${COMMENTARY_MISSION_LIMITS.maxMinutes} minutes. ${COMMENTARY_MISSION_LIMITS.defaultMinutes} when the owner names no time.`)),
})
const watchValues = strictObject({
  condition: pipe(string(), minLength(1), maxLength(WATCH_MISSION_LIMITS.maxConditionLength), description('What to wait for, in the owner\'s words, for example "HP is below half".')),
  app: pipe(string(), maxLength(120), description('The app of the window to watch, as the owner names it. An empty string for the app in front.')),
  region: pipe(picklist(WATCH_REGIONS), description('Where in the window to look, from the owner\'s words, for example "top-right" for "the top right". "full" when the owner names no place.')),
  minutes: pipe(number(), integer(), description(`The longest time to wait, ${WATCH_MISSION_LIMITS.minMinutes} to ${WATCH_MISSION_LIMITS.maxMinutes} minutes. ${WATCH_MISSION_LIMITS.defaultMinutes} when the owner names no time.`)),
})
const startParameters = strictObject({
  template: pipe(picklist(MISSION_TEMPLATES.map(template => template.name)), description('The mission template.')),
  values: pipe(union([reminderValues, smallTalkValues, commentaryValues, watchValues]), description('The values of the template: the reminder, small-talk, commentary, screen-talk or watch-together, or watch values.')),
})

/** The templates whose values have this shape. The templates that see a window share one shape. */
function templatesOfValues(values: object): readonly MissionTemplate['name'][] {
  if ('text' in values)
    return ['reminder']
  if ('condition' in values)
    return ['watch']
  return 'app' in values ? ['commentary', 'screen-talk', 'watch-together'] : ['small-talk']
}
const listParameters = strictObject({})
const stopParameters = strictObject({ id: pipe(string(), minLength(1), description('The mission id, as the mission list shows it.')) })

/** What the mission tools change. The caller binds them to the owner conversation of the run. */
interface CreateMissionToolsOptions {
  missions: () => readonly MissionInstance[]
  addReminder: (request: ReminderRequest) => Promise<{ ok: true, mission: MissionInstance } | { ok: false, reason: string }>
  addSmallTalk: (request: SmallTalkRequest) => Promise<{ ok: true, mission: MissionInstance } | { ok: false, reason: string }>
  addCommentary: (request: CommentaryRequest) => Promise<{ ok: true, mission: MissionInstance } | { ok: false, reason: string }>
  addScreenTalk: (request: ScreenTalkRequest) => Promise<{ ok: true, mission: MissionInstance } | { ok: false, reason: string }>
  addWatch: (request: WatchRequest) => Promise<{ ok: true, mission: MissionInstance } | { ok: false, reason: string }>
  stop: (id: string) => Promise<boolean>
  /** The app in front, when the named app has no window of its own and is not in front. Otherwise undefined. */
  frontInsteadOf: (app: string) => Promise<string | undefined>
}

function startOf(input: { kind: 'after' | 'at', at: string, minutes: number }): ReminderStart {
  return input.kind === 'after' ? { kind: 'after', minutes: input.minutes } : { kind: 'at', at: input.at }
}

function repeatOf(input: { kind: 'once' | 'daily' | 'weekdays' | 'weekly' | 'interval', days: number[], minutes: number }): ReminderRepeat {
  switch (input.kind) {
    case 'weekly':
      return { kind: 'weekly', days: input.days }
    case 'interval':
      return { kind: 'interval', minutes: input.minutes }
    default:
      return { kind: input.kind }
  }
}

function describeRepeat(repeat: ReminderRepeat) {
  switch (repeat.kind) {
    case 'weekly':
      return `weekly on days ${repeat.days.join(', ')}`
    case 'interval':
      return `every ${repeat.minutes} minutes`
    default:
      return repeat.kind
  }
}

function describeMission(mission: MissionInstance) {
  if (mission.template === 'small-talk')
    return `- ${mission.id}: small-talk${mission.values.solo ? ' (solo)' : ''}, until ${formatTimePrefix(mission.values.endsAt).trim()}`
  if (mission.template === 'commentary')
    return `- ${mission.id}: commentary on ${mission.values.app}, until ${formatTimePrefix(mission.values.endsAt).trim()} or until no window of the app is open for 5 minutes`
  if (mission.template === 'screen-talk')
    return `- ${mission.id}: ${mission.values.video ? 'you watch' : 'screen talk while you see'} ${mission.values.app}${mission.values.video ? ' together with the owner' : ''}, until ${formatTimePrefix(mission.values.endsAt).trim()} or until no window of the app is open for 5 minutes`
  if (mission.template === 'watch')
    return `- ${mission.id}: watch "${mission.values.condition}" in ${mission.values.app} (${mission.values.region}), until ${formatTimePrefix(mission.values.endsAt).trim()}`
  const repeat = describeRepeat(mission.values.repeat)
  const next = mission.nextRunAt === undefined ? mission.status : `next ${formatTimePrefix(mission.nextRunAt).trim()}`
  return `- ${mission.id}: ${mission.template}, "${mission.values.text}", ${repeat}, ${next}`
}

/**
 * Creates the mission tools for one run in the owner's own conversation.
 * The model can only start and stop missions. Code checks each value, and a refusal tells the model what to change.
 */
export async function createMissionTools(options: CreateMissionToolsOptions): Promise<ExecutableTool[]> {
  const templates = MISSION_TEMPLATES.map(template => `- ${template.name}: ${template.description} Values: ${template.values}`).join('\n')
  return [
    tool({
      name: START_MISSION_TOOL_NAME,
      description: `Start a mission when the owner asks for one, for example a reminder, small talk, commentary, or a watch. Use it only for the owner's own request. Templates:\n${templates}`,
      inputSchema: await toJsonSchema(startParameters) as JSONSchema7,
      strict: true,
      execute: async (rawInput) => {
        const parsed = safeParse(startParameters, rawInput)
        if (!parsed.success)
          return `Mission not started: ${summarize(parsed.issues)}`
        const { template, values } = parsed.output
        if (!templatesOfValues(values).includes(template))
          return `Mission not started: the values do not match the template "${template}".`
        const app = 'app' in values ? values.app.trim() : ''
        // The capture starts again for a new mission, and it then forgets the app in front. So this read comes first.
        const front = app ? await options.frontInsteadOf(app) : undefined
        const result = 'text' in values
          ? await options.addReminder({ text: values.text, start: startOf(values.start), repeat: repeatOf(values.repeat) })
          : 'condition' in values
            ? await options.addWatch({ condition: values.condition, app: values.app, region: values.region, minutes: values.minutes })
            : 'app' in values
              ? template === 'commentary'
                ? await options.addCommentary({ app: values.app, minutes: values.minutes })
                : await options.addScreenTalk({ app: values.app, minutes: values.minutes, ...(template === 'watch-together' ? { video: true } : {}) })
              : await options.addSmallTalk({ minutes: values.minutes, solo: values.solo })
        if (!result.ok)
          return `Mission not started: ${result.reason}`
        // A live check heard a first reply of about 5 minutes, before any line of the solo talk. The talk has its own turns.
        if (result.mission.template === 'small-talk' && result.mission.values.solo)
          return `Started mission:\n${describeMission(result.mission)}\nSay one short sentence now. Your solo talk comes in the next turns, so do not start it in this reply.`
        if (front)
          return `Started mission:\n${describeMission(result.mission)}\nThe app "${app}" has no window of its own now, and the app in front is "${front}". When the owner means what is on the screen now, stop this mission and start it again with an empty app. Otherwise it waits for the window.`
        return `Started mission:\n${describeMission(result.mission)}`
      },
    }),
    tool({
      name: LIST_MISSIONS_TOOL_NAME,
      description: 'List the active missions with their ids.',
      inputSchema: await toJsonSchema(listParameters) as JSONSchema7,
      strict: true,
      execute: async () => {
        const active = options.missions().filter(isMissionActive)
        return active.length ? active.map(describeMission).join('\n') : 'No active missions.'
      },
    }),
    tool({
      name: STOP_MISSION_TOOL_NAME,
      description: 'Stop one active mission when the owner asks, for example when the owner wants small talk to end.',
      inputSchema: await toJsonSchema(stopParameters) as JSONSchema7,
      strict: true,
      execute: async (rawInput) => {
        const parsed = safeParse(stopParameters, rawInput)
        if (!parsed.success)
          return 'Give the id of an active mission.'
        return await options.stop(parsed.output.id) ? `Stopped mission "${parsed.output.id}".` : 'No active mission with that id.'
      },
    }),
  ]
}
