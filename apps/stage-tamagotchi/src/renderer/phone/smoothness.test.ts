import { describe, expect, it } from 'vitest'

import { summarizeFrames } from './smoothness'

describe('summarizeFrames', () => {
  it('gives the frame rate of an even run', () => {
    expect(summarizeFrames(Array.from<number>({ length: 600 }).fill(1000 / 60))).toEqual({ framesPerSecond: 60, slowest: 60 })
  })

  it('shows a stutter in the slowest frames, which the mean hides', () => {
    const durations = [...Array.from<number>({ length: 495 }).fill(10), ...Array.from<number>({ length: 5 }).fill(100)]
    expect(summarizeFrames(durations)).toEqual({ framesPerSecond: 92, slowest: 10 })
  })
})
