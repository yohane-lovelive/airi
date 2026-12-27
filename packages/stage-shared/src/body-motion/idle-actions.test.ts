import type { IdleActionId } from './idle-actions'

import { describe, expect, it } from 'vitest'

import { gestureGroupOfHumanBone } from './gesture-layer'
import { idleActionGesture, mirroredGesture } from './idle-actions'

const ACTIONS: IdleActionId[] = ['stretch', 'yawn', 'look-around', 'glance', 'peek', 'wake', 'read', 'phone', 'hands-behind', 'hum', 'doze']

describe('idleActionGesture', () => {
  it('keys each track from the start to the end, in order, and only on bones that a gesture can move', () => {
    for (const id of ACTIONS) {
      const gesture = idleActionGesture(id, 40)
      for (const [bone, keys] of Object.entries(gesture.tracks)) {
        expect(gestureGroupOfHumanBone(bone), `${id} ${bone}`).toBeDefined()
        const times = keys.map(([time]) => time)
        expect(times[0], `${id} ${bone}`).toBe(0)
        expect(times.at(-1), `${id} ${bone}`).toBe(gesture.duration)
        expect(times.every((time, index) => index === 0 || time > times[index - 1]), `${id} ${bone}`).toBe(true)
      }
      for (const keys of Object.values(gesture.face ?? {}))
        expect(keys.at(-1)?.[1], id).toBe(0)
    }
  })

  it('repeats a pastime for about the asked time, and names each length', () => {
    const minute = idleActionGesture('read', 60)
    const short = idleActionGesture('read', 0)

    expect(minute.duration).toBeCloseTo(1.2 + 6 * 9 + 1.2)
    expect(short.duration).toBeCloseTo(1.2 + 9 + 1.2)
    expect(minute.id).not.toBe(short.id)
    expect(minute.prop).toMatchObject({ kind: 'book' })
    expect(minute.prop!.to).toBeLessThan(minute.duration)
  })
})

describe('mirroredGesture', () => {
  it('gives the motion of one arm to the other one, and turns the head to the other side', () => {
    const yawn = idleActionGesture('yawn')
    const mirrored = mirroredGesture(yawn)

    expect(mirrored.tracks.rightUpperArm).toBeUndefined()
    // The mirrored arm starts at its own side.
    expect(mirrored.tracks.leftUpperArm[0]).toEqual([0, 0, -0, -72])
    expect(mirrored.tracks.head.find(([time]) => time === 2)).toEqual([2, -10, -0, -4])
  })
})
