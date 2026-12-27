import { describe, expect, it } from 'vitest'

import { GestureFacePlayer } from './gesture-face'

describe('gestureFacePlayer', () => {
  it('moves the eyelids along the keys, and gives the morph back at 0 once', () => {
    const written: number[] = []
    const mouth: number[] = []
    const morphs = { eyesClosed: (weight: number) => written.push(weight), mouthOpen: (weight: number) => mouth.push(weight) }
    const face = { eyesClosed: [[1, 0], [2, 1], [3, 0]] as const }
    const player = new GestureFacePlayer()

    for (const seconds of [0.5, 1.5, 2, 3.5, 4])
      player.update({ face, seconds, weight: 1 }, morphs)

    // Before the first key and after the release, the blink owns the eyelids.
    expect(written).toEqual([0.5, 1, 0])
    expect(mouth).toEqual([])
  })

  it('opens the eyes when the gesture stops in its middle', () => {
    const written: number[] = []
    const morphs = { eyesClosed: (weight: number) => written.push(weight), mouthOpen: () => {} }
    const player = new GestureFacePlayer()

    player.update({ face: { eyesClosed: [[0, 1]] }, seconds: 1, weight: 1 }, morphs)
    player.update(undefined, morphs)
    player.update(undefined, morphs)

    expect(written).toEqual([1, 0])
  })
})
