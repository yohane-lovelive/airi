import type { PropBody } from './gesture-extras'

import { describe, expect, it } from 'vitest'

import { GestureExtras } from './gesture-extras'
import { idleActionGesture, mirroredGesture } from './idle-actions'

const BODY: PropBody = {
  leftHand: [0.2, 1, 0.3],
  rightHand: [-0.2, 1, 0.3],
  head: [0, 1.4, 0],
  leftShoulder: [0.2, 1.2, 0],
  rightShoulder: [-0.2, 1.2, 0],
}

function createExtras(body: PropBody | undefined = BODY) {
  const props: { kind: string, matrix: number[] }[] = []
  const eyes: number[] = []
  const extras = new GestureExtras<{ kind: string, matrix: number[] }>({
    morphs: { eyesClosed: weight => eyes.push(weight), mouthOpen: () => {} },
    body: () => body,
    addProp: (kind) => {
      const prop = { kind, matrix: [] as number[] }
      props.push(prop)
      return prop
    },
    moveProp: (prop, matrix) => prop.matrix = matrix,
    removeProp: prop => props.splice(props.indexOf(prop), 1),
  })
  return { extras, props, eyes }
}

describe('gestureExtras', () => {
  it('holds a book only while she reads, between both hands', () => {
    const { extras, props } = createExtras()
    const read = idleActionGesture('read', 30)
    extras.play(read)

    extras.update({ seconds: 0.2, weight: 0.5 })
    expect(props).toEqual([])
    extras.update({ seconds: 5, weight: 1 })
    expect(props.map(prop => prop.kind)).toEqual(['book'])
    expect(props[0].matrix[12]).toBeCloseTo(0)
    extras.update({ seconds: read.duration - 0.1, weight: 1 })
    expect(props).toEqual([])
  })

  it('holds a phone in the hand of the arm that moves', () => {
    const { extras, props } = createExtras()

    extras.play(idleActionGesture('phone', 30))
    extras.update({ seconds: 5, weight: 1 })
    expect(props[0].matrix[12]).toBeLessThan(-0.1)

    extras.play(mirroredGesture(idleActionGesture('phone', 30)))
    extras.update({ seconds: 5, weight: 1 })
    expect(props).toHaveLength(1)
    expect(props[0].matrix[12]).toBeGreaterThan(0.1)
  })

  it('drops the book and opens the eyes when the gesture stops', () => {
    const { extras, props, eyes } = createExtras()

    extras.play(idleActionGesture('read', 30))
    extras.update({ seconds: 5, weight: 1 })
    expect(extras.gaze).toBe('down')
    extras.update(undefined)
    expect(props).toEqual([])
    expect(extras.gaze).toBeUndefined()

    extras.play(idleActionGesture('doze', 30))
    extras.update({ seconds: 4, weight: 1 })
    extras.update(undefined)
    extras.update(undefined)
    expect(eyes.at(0)).toBeGreaterThan(0.5)
    expect(eyes.slice(1)).toEqual([0])
  })
})
