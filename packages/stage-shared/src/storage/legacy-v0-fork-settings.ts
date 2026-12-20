import type { LegacyV0SettingTarget } from './legacy-v0-settings'

/**
 * The `localStorage` keys that the autonomy features of this fork stored in v0, and the settings that they move to.
 *
 * The table is apart from `legacy-v0-settings.ts`, so a merge of upstream does not touch it. It is history too: a new
 * setting of the fork does not belong here.
 */
export const LEGACY_V0_FORK_SETTINGS: ReadonlyMap<string, LegacyV0SettingTarget> = new Map<string, LegacyV0SettingTarget>([
  ['airi/device-id', { feature: 'device-floor', scope: 'device', key: 'device-floor.device-id' }],
  ['automatic-response/enabled', { feature: 'automatic-response', scope: 'device', key: 'automatic-response.enabled' }],
  ['initiative/enabled', { feature: 'initiative', scope: 'device', key: 'initiative.enabled' }],
  ['initiative/idle-interval-minutes', { feature: 'initiative', scope: 'device', key: 'initiative.idle-interval-minutes' }],
  ['initiative/daily-turn-budget', { feature: 'initiative', scope: 'device', key: 'initiative.daily-turn-budget' }],
  ['initiative/commentary-interval-seconds', { feature: 'initiative', scope: 'device', key: 'initiative.commentary-interval-seconds' }],
  ['initiative/small-talk-interval-minutes', { feature: 'initiative', scope: 'device', key: 'initiative.small-talk-interval-minutes' }],
  ['initiative/solo-pause-seconds', { feature: 'initiative', scope: 'device', key: 'initiative.solo-pause-seconds' }],
  ['initiative/quiet-hours-enabled', { feature: 'initiative', scope: 'device', key: 'initiative.quiet-hours-enabled' }],
  ['initiative/quiet-hours-start', { feature: 'initiative', scope: 'device', key: 'initiative.quiet-hours-start' }],
  ['initiative/quiet-hours-end', { feature: 'initiative', scope: 'device', key: 'initiative.quiet-hours-end' }],
  ['initiative/talk-control', { feature: 'initiative', scope: 'device', key: 'initiative.talk-control' }],
  ['initiative/greeting-enabled', { feature: 'initiative', scope: 'device', key: 'initiative.greeting-enabled' }],
  ['initiative/welcome-back-enabled', { feature: 'initiative', scope: 'device', key: 'initiative.welcome-back-enabled' }],
  ['missions/enabled', { feature: 'missions', scope: 'device', key: 'missions.enabled' }],
  ['missions/missed-age-limit-hours', { feature: 'missions', scope: 'device', key: 'missions.missed-age-limit-hours' }],
  ['perception/enabled', { feature: 'perception', scope: 'device', key: 'perception.enabled' }],
  ['perception/paused', { feature: 'perception', scope: 'device', key: 'perception.paused' }],
  ['perception/exclusions', { feature: 'perception', scope: 'device', key: 'perception.exclusions' }],
  ['perception/images-per-hour', { feature: 'perception', scope: 'device', key: 'perception.images-per-hour' }],
  ['perception/commentary-images-per-hour', { feature: 'perception', scope: 'device', key: 'perception.commentary-images-per-hour' }],
  ['perception/frame-policy', { feature: 'perception', scope: 'device', key: 'perception.frame-policy' }],
  ['perception/sent-image-times', { feature: 'perception', scope: 'device', key: 'perception.sent-image-times' }],
  ['settings/unity-stage/output', { feature: 'unity-stage', scope: 'device', key: 'unity-stage.output' }],
  ['settings/mmd/graphics/quality', { feature: 'mmd', scope: 'device', key: 'mmd.graphics-quality' }],
  ['settings/mmd/graphics/adjustments', { feature: 'mmd', scope: 'device', key: 'mmd.graphics-adjustments' }],
  ['settings/mmd/graphics/render-mode', { feature: 'mmd', scope: 'device', key: 'mmd.render-mode' }],
  ['settings/mmd/graphics/material-surfaces', { feature: 'mmd', scope: 'device', key: 'mmd.material-surfaces' }],
  ['settings/mmd/body-motion', { feature: 'mmd', scope: 'device', key: 'mmd.body-motion' }],
  ['settings/stage-ui-three/body-motion', { feature: 'three', scope: 'device', key: 'three.body-motion' }],
  ['settings/web-search/autonomous-per-day', { feature: 'web-search', scope: 'device', key: 'web-search.autonomous-per-day' }],
  ['settings/web-search/autonomous-usage', { feature: 'web-search', scope: 'device', key: 'web-search.autonomous-usage' }],
  ['settings/web-search/mcp-tool-name', { feature: 'web-search', scope: 'device', key: 'web-search.mcp-tool-name' }],
  ['settings/memory/history-summary', { feature: 'history-summary', scope: 'profile', key: 'history-summary.enabled', syncGroup: 'none' }],
  ['memory/owner-profile-enabled', { feature: 'owner-profile', scope: 'profile', key: 'owner-profile.enabled', syncGroup: 'none' }],
  ['memory/work-enabled', { feature: 'memory-work', scope: 'profile', key: 'memory-work.enabled', syncGroup: 'none' }],
  ['memory/work-through', { feature: 'memory-work', scope: 'profile', key: 'memory-work.through', syncGroup: 'none' }],
  ['memory/merge-checked-at', { feature: 'memory-work', scope: 'profile', key: 'memory-work.merge-checked-at', syncGroup: 'none' }],
  ['memory/merge-distinct', { feature: 'memory-work', scope: 'profile', key: 'memory-work.merge-distinct', syncGroup: 'none' }],
  ['memory/recent-merges', { feature: 'memory-work', scope: 'profile', key: 'memory-work.recent-merges', syncGroup: 'none' }],
])

/** The renderers whose display model settings had one value for all models. */
const LEGACY_DISPLAY_MODEL_KEY = /^settings\/(?:live2d|stage-ui-three|mmd|spine|tachie)\/.+/

/**
 * The target of a display model setting from before ADR 2026-11-17, for example `settings/live2d/scale`.
 *
 * Upstream moved these keys to the model in a release that no build of this fork had, so its table lacks them. They
 * become the value that the first active model of the renderer takes. See `useModelScopedSetting`.
 *
 * @example
 * legacyDisplayModelSettingTarget('settings/mmd/position')?.key // => 'avatar-default.mmd.position'
 */
export function legacyDisplayModelSettingTarget(legacyKey: string): LegacyV0SettingTarget | undefined {
  if (!LEGACY_DISPLAY_MODEL_KEY.test(legacyKey))
    return undefined
  const name = legacyKey.slice('settings/'.length).replaceAll('/', '.')
  return { feature: 'avatar-default', scope: 'profile', key: `avatar-default.${name}`, syncGroup: 'characters' }
}

/**
 * The IndexedDB databases of the fork in v0. Each one moves into `sync_meta` of the profile under its own key prefix,
 * where the storage mount of the same name reads it. See `database/storage.ts` in `@proj-airi/stage-ui`.
 */
export const LEGACY_V0_FORK_DATABASES = [
  { name: 'airi-intentions', store: 'intentions', keyPrefix: 'intentions:' },
  { name: 'airi-missions', store: 'missions', keyPrefix: 'missions:' },
  { name: 'airi-motions', store: 'motions', keyPrefix: 'motions:' },
  { name: 'airi-timeline', store: 'timelines', keyPrefix: 'timeline:' },
  { name: 'airi-usage', store: 'usage', keyPrefix: 'usage:' },
  { name: 'airi-owner-profile', store: 'profile', keyPrefix: 'owner-profile:' },
] as const
