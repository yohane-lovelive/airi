import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { createMoodContext } from './chat/context-providers'
import { useMoodStore } from './mood'

describe('mood store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('keeps a mood for each character, also in a store that starts later', () => {
    const moods = useMoodStore()
    const before = moods.moodOf('mood-test-a').feeling
    const other = moods.moodOf('mood-test-b').feeling
    for (let count = 0; count < 5; count++)
      moods.feel('mood-test-a', { type: 'owner-message' })

    setActivePinia(createPinia())
    const restarted = useMoodStore()
    expect(restarted.moodOf('mood-test-a').feeling).toBeGreaterThan(before + 0.4)
    expect(restarted.moodOf('mood-test-a').temper).toBeGreaterThan(0.05)
    expect(restarted.moodOf('mood-test-b').feeling).toBeCloseTo(other, 3)
    expect(createMoodContext(restarted.moodOf('mood-test-a'))?.text).toContain('Your mood now')
  })

  it('leaves the character as always while the setting is off', () => {
    const moods = useMoodStore()
    moods.enabled = false
    moods.feel('mood-test-c', { type: 'owner-message' })
    expect(moods.moodOf('mood-test-c')).toEqual({ feeling: 0, temper: 0 })
    expect(createMoodContext(moods.moodOf('mood-test-c'))).toBeUndefined()
    moods.enabled = true
  })
})
