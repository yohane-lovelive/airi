import { PmxObject } from '@moeru/three-mmd'

/**
 * The heaviest mass that a moving rigid body keeps: 2^20.
 *
 * Bullet in Ammo computes with 32-bit floats. Its solver drops a joint row when the inverse masses of the two bodies
 * add up to `FLT_EPSILON` (2^-23) or less. A body of 2^23 or more that hangs on a static body then falls free.
 * This limit leaves a factor of 8 below that mass.
 */
export const MAX_RIGID_BODY_MASS = 2 ** 20

type MassOfBody = Pick<PmxObject.RigidBody, 'mass' | 'physicsMode'>

/**
 * Tells the factor that brings the heaviest moving rigid body of a model to {@link MAX_RIGID_BODY_MASS} or less.
 *
 * The factor is a power of two, so each mass ratio of the model stays exact. It is 1 for a model within the limit.
 * A static body does not count, because the physics gives it no mass.
 *
 * @example
 * rigidBodyMassScale([{ mass: 2 ** 22, physicsMode: 1 }, { mass: 1, physicsMode: 1 }])
 * // => 0.25
 */
export function rigidBodyMassScale(bodies: readonly MassOfBody[]): number {
  let heaviest = 0
  for (const body of bodies) {
    if (body.physicsMode !== PmxObject.RigidBody.PhysicsMode.FollowBone && Number.isFinite(body.mass))
      heaviest = Math.max(heaviest, body.mass)
  }
  if (heaviest <= MAX_RIGID_BODY_MASS)
    return 1
  return 2 ** -Math.ceil(Math.log2(heaviest / MAX_RIGID_BODY_MASS))
}

/**
 * Returns the rigid bodies of a model with masses that Bullet can solve. A model within the limit gets its own array
 * back, so the caller can tell that nothing changed.
 *
 * A joint moves two bodies by the ratio of their masses, and gravity moves each body the same. So one factor for
 * every mass keeps the motion of the model.
 *
 * @example
 * fitRigidBodyMasses([{ mass: 2 ** 22, physicsMode: 1 }, { mass: 2, physicsMode: 1 }])
 * // => [{ mass: 2 ** 20, physicsMode: 1 }, { mass: 0.5, physicsMode: 1 }]
 */
export function fitRigidBodyMasses<Body extends MassOfBody>(bodies: readonly Body[]): readonly Body[] {
  const scale = rigidBodyMassScale(bodies)
  if (scale === 1)
    return bodies
  return bodies.map(body => ({ ...body, mass: body.mass * scale }))
}
