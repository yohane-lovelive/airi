import { describe, expect, it } from 'vitest'

import { addBodyRotations, BodyBearing } from './body-bearing'
import { MusicSway } from './music-sway'

const FRAME = 1 / 60

/** Runs `seconds` of frames and hears a beat at each of `beats`. Returns the largest lean of the last second. */
function listen(sway: MusicSway, beats: readonly number[], seconds: number) {
  const waiting = [...beats]
  let largest = 0
  for (let time = 0; time < seconds; time += FRAME) {
    while (waiting.length && waiting[0] <= time) {
      sway.beat()
      waiting.shift()
    }
    const { lean } = sway.update(FRAME)
    if (time > seconds - 1)
      largest = Math.max(largest, Math.abs(lean))
  }
  return largest
}

function steadyBeats(gap: number, seconds: number) {
  return Array.from({ length: Math.floor(seconds / gap) }, (_, index) => index * gap)
}

describe('musicSway', () => {
  it('sways to music, also when the detector misses beats', () => {
    expect(listen(new MusicSway(), steadyBeats(0.5, 10), 10)).toBeGreaterThan(0.9)
    const missed = steadyBeats(0.5, 10).filter((_, index) => index % 5 !== 3)
    expect(listen(new MusicSway(), missed, 10)).toBeGreaterThan(0.9)
  })

  it('stays still for sounds without a rhythm', () => {
    const sounds = [0, 0.31, 1.42, 1.79, 2.95, 3.62, 3.99, 5.53, 6.21, 7.04, 7.41, 8.87, 9.6]
    expect(listen(new MusicSway(), sounds, 10)).toBeLessThan(0.5)
    expect(listen(new MusicSway(), [1, 1.5, 2], 4)).toBe(0)
  })

  it('stands still again after the music ends', () => {
    expect(listen(new MusicSway(), steadyBeats(0.5, 6), 14)).toBeLessThan(0.02)
  })

  it('reaches a side on the beat', () => {
    const sway = new MusicSway()
    let onBeat = 0
    for (let frame = 0; frame < 60 * 12; frame++) {
      const beat = frame % 30 === 0
      if (beat)
        sway.beat()
      const { lean, nod } = sway.update(FRAME)
      if (beat && frame > 60 * 10)
        onBeat = Math.min(Math.abs(lean), nod)
    }
    expect(onBeat).toBeGreaterThan(0.85)
  })
})

describe('bodyBearing', () => {
  it('stands up straight in a good mood and looks down in a quiet one, without a jump', () => {
    const cheerful = new BodyBearing()
    const quiet = new BodyBearing()
    expect(Math.abs(cheerful.update(FRAME, 1).chest.x)).toBeLessThan(0.001)
    for (let time = 0; time < 15; time += FRAME) {
      cheerful.update(FRAME, 1)
      quiet.update(FRAME, -1)
    }
    expect(cheerful.update(FRAME, 1).chest.x).toBeCloseTo(-0.05, 2)
    expect(quiet.update(FRAME, -1).head.x).toBeCloseTo(0.12, 2)
  })

  it('adds the offsets of two layers', () => {
    const one = { x: 1, y: 2, z: 3 }
    const bones = { spine: one, chest: one, neck: one, head: one }
    expect(addBodyRotations(bones, bones).neck).toEqual({ x: 2, y: 4, z: 6 })
  })
})
