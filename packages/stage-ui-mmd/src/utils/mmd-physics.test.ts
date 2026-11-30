import { describe, expect, it } from 'vitest'

import { fitRigidBodyMasses, MAX_RIGID_BODY_MASS, rigidBodyMassScale } from './mmd-physics'

const FOLLOW_BONE = 0
const PHYSICS = 1
const PHYSICS_WITH_BONE = 2

describe('rigidBodyMassScale', () => {
  it('keeps a model within the limit', () => {
    expect(rigidBodyMassScale([])).toBe(1)
    expect(rigidBodyMassScale([{ mass: 0.1, physicsMode: PHYSICS }, { mass: MAX_RIGID_BODY_MASS, physicsMode: PHYSICS }])).toBe(1)
  })

  it('brings the heaviest moving body to the limit or less, by a power of two', () => {
    expect(rigidBodyMassScale([{ mass: MAX_RIGID_BODY_MASS * 4, physicsMode: PHYSICS }])).toBe(0.25)
    expect(rigidBodyMassScale([{ mass: MAX_RIGID_BODY_MASS * 5, physicsMode: PHYSICS_WITH_BONE }])).toBe(0.125)

    // The heaviest mass of the model of the live check.
    const scale = rigidBodyMassScale([{ mass: 7.976645055609429e+21, physicsMode: PHYSICS }])
    expect(Number.isInteger(Math.log2(scale))).toBe(true)
    expect(7.976645055609429e+21 * scale).toBeLessThanOrEqual(MAX_RIGID_BODY_MASS)
    expect(7.976645055609429e+21 * scale).toBeGreaterThan(MAX_RIGID_BODY_MASS / 2)
  })

  it('does not count a static body, or a mass that is not a number', () => {
    expect(rigidBodyMassScale([{ mass: 1e30, physicsMode: FOLLOW_BONE }, { mass: 2, physicsMode: PHYSICS }])).toBe(1)
    expect(rigidBodyMassScale([{ mass: Number.NaN, physicsMode: PHYSICS }, { mass: Number.POSITIVE_INFINITY, physicsMode: PHYSICS }])).toBe(1)
  })
})

describe('fitRigidBodyMasses', () => {
  it('gives the same array back for a model within the limit', () => {
    const bodies = [{ mass: 1, physicsMode: PHYSICS }, { mass: 300, physicsMode: PHYSICS }]

    expect(fitRigidBodyMasses(bodies)).toBe(bodies)
  })

  it('keeps each mass ratio and the other fields of a body', () => {
    // ROOT CAUSE:
    //
    // If a hair chain had masses up to 8e21, the hair fell away from the head.
    // This happens because Bullet drops a joint row of such a mass.
    //
    // We fixed this by one factor for every mass of the model.
    const bodies = [
      { name: 'root', mass: 8e21, physicsMode: PHYSICS },
      { name: 'child', mass: 8e21 / 3, physicsMode: PHYSICS },
      { name: 'tip', mass: 0.1, physicsMode: PHYSICS },
      { name: 'head', mass: 10, physicsMode: FOLLOW_BONE },
    ]

    const fitted = fitRigidBodyMasses(bodies)

    expect(fitted.map(body => body.name)).toEqual(['root', 'child', 'tip', 'head'])
    expect(fitted[0].mass).toBeLessThanOrEqual(MAX_RIGID_BODY_MASS)
    expect(fitted[0].mass / fitted[1].mass).toBe(bodies[0].mass / bodies[1].mass)
    expect(fitted[0].mass / fitted[2].mass).toBe(bodies[0].mass / bodies[2].mass)
    expect(bodies[0].mass).toBe(8e21)
  })
})
