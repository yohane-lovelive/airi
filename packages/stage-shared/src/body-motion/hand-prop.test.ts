import { describe, expect, it } from 'vitest'

import { handPropMatrix } from './hand-prop'

describe('handPropMatrix', () => {
  it('puts a book between the hands, with its pages to the face and its top away from the body', () => {
    // She faces +Z, so her left side is at +X. The hands are in front of her and lower than the head.
    const matrix = handPropMatrix({
      hands: [[0.1, 1, 0.3], [-0.1, 1, 0.3]],
      head: [0, 1.3, 0],
      leftShoulder: [0.2, 1.2, 0],
      rightShoulder: [-0.2, 1.2, 0],
    })
    const [right, up, toFace, position] = [0, 4, 8, 12].map(start => matrix.slice(start, start + 3))

    // The size is the width of the shoulders.
    expect(Math.hypot(...right)).toBeCloseTo(0.4)
    // The right side of the page is at her right hand.
    expect(right[0]).toBeCloseTo(-0.4)
    expect(up[1]).toBeGreaterThan(0)
    expect(up[2]).toBeGreaterThan(0)
    expect(toFace[1]).toBeGreaterThan(0)
    expect(toFace[2]).toBeLessThan(0)
    expect(position[0]).toBeCloseTo(0)
  })
})
