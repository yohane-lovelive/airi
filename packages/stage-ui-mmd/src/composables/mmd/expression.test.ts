import type { MorphSlot } from '../../constants/morphs'
import type { MorphController } from './morph'

import { describe, expect, it } from 'vitest'

import { Emotion } from '../../constants/emotions'
import { useMMDEmote } from './expression'

function createMorphs() {
  const weights = new Map<MorphSlot, number>()
  return {
    get: (slot: MorphSlot) => weights.get(slot) ?? 0,
    set: (slot: MorphSlot, weight: number) => void weights.set(slot, weight),
  } as MorphController
}

describe('useMMDEmote', () => {
  it('shows the mood on the neutral face without the closed eyes of a smile', () => {
    const morphs = createMorphs()
    const emote = useMMDEmote(morphs)

    emote.setMood(0.5)
    emote.update(1)
    expect(morphs.get('mouthCornersUp')).toBeGreaterThan(0)
    expect(morphs.get('mouthCornersUp')).toBeLessThan(0.45)
    emote.update(1.1)
    expect(morphs.get('mouthCornersUp')).toBeCloseTo(0.45)
    expect(morphs.get('smile')).toBe(0)

    emote.setMood(-1)
    emote.update(2.1)
    expect(morphs.get('mouthCornersUp')).toBe(0)
    expect(morphs.get('mouthCornersDown')).toBeCloseTo(0.6)
    expect(morphs.get('blush')).toBe(0)
  })

  it('hides the mood behind an emotion, and shows the newest mood after it', () => {
    const morphs = createMorphs()
    const emote = useMMDEmote(morphs)

    emote.setMood(1)
    emote.update(2.1)
    emote.setEmotion(Emotion.Angry)
    emote.setMood(0.5)
    emote.update(1)
    expect(morphs.get('mouthCornersUp')).toBe(0)
    expect(morphs.get('anger')).toBeCloseTo(0.8)

    emote.setEmotion(Emotion.Neutral)
    emote.update(1)
    expect(morphs.get('anger')).toBe(0)
    expect(morphs.get('mouthCornersUp')).toBeCloseTo(0.45)
  })
})
