import type { Mood, MoodEvent, MoodState } from '@proj-airi/core-agent'

import { initiativeTimeFrom, moodAt, moveMood, NEUTRAL_MOOD } from '@proj-airi/core-agent'
import { defineDeviceSetting, defineProfileSetting, useDeviceSetting, useProfileSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'

// The settings that this module reads and writes. The sync of the settings leaves the moods out: they are records of
// `useAutonomySyncStore`, which only a self-hosted server has.
defineDeviceSetting('mood', 'enabled')
defineProfileSetting('mood', 'states', { syncGroup: 'none' })

/**
 * The mood of each character. The talks with the owner move it, it lasts for days, and it goes on after a restart.
 * It calls no model, so it is on by default.
 *
 * Use when:
 * - A line of the owner or an emotion of the character moves the mood.
 * - The face, the posture, the words, or the timing of her talk shows it.
 */
export const useMoodStore = defineStore('mood', () => {
  const enabled = useDeviceSetting<boolean>('mood.enabled', true)
  const states = useProfileSetting<Record<string, MoodState>>('mood.states', {})

  /** The mood of a character at `now`. While the setting is off, each character is as always. */
  function moodOf(characterId: string | undefined, now = new Date()): Mood {
    return enabled.value && characterId ? moodAt(states.value[characterId], initiativeTimeFrom(now), characterId) : NEUTRAL_MOOD
  }

  function feel(characterId: string | undefined, event: MoodEvent) {
    if (!enabled.value || !characterId)
      return
    states.value = { ...states.value, [characterId]: moveMood(states.value[characterId], event, initiativeTimeFrom(new Date()), characterId) }
  }

  /** Takes the moods of another device. */
  function applySyncMoods(moods: Record<string, MoodState>) {
    if (Object.keys(moods).length)
      states.value = { ...states.value, ...moods }
  }

  return { enabled, states, moodOf, feel, applySyncMoods }
})
