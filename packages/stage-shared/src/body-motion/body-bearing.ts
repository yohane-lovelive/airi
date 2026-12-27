import type { BodyMotionBone, BodyRotation } from './procedural'

import { MusicSway } from './music-sway'
import { BODY_MOTION_BONES } from './procedural'

/** The mood changes the posture within some seconds, so a change is not a motion of its own. */
const MOOD_FOLLOW_SECONDS = 2.5

type BodyRotations = Record<BodyMotionBone, BodyRotation>

/**
 * The posture of a mood, in radians. A cheerful character stands up straight and tilts her head, and a quiet one hangs it.
 *
 * @param mood -1 quiet to 1 cheerful.
 */
function moodPosture(mood: number): Record<BodyMotionBone, number> & { headTilt: number } {
  return mood > 0
    ? { spine: -0.02 * mood, chest: -0.05 * mood, neck: 0, head: 0.03 * mood, headTilt: 0.12 * mood }
    : { spine: -0.03 * mood, chest: -0.06 * mood, neck: -0.08 * mood, head: -0.12 * mood, headTilt: 0 }
}

/**
 * How the character holds her body, apart from what she does: her posture in this mood, and a sway to music.
 *
 * It returns offsets, as `ProceduralBodyMotion` does, so VRM and MMD models share it. Add the two with
 * {@link addBodyRotations}.
 */
export class BodyBearing {
  private readonly music = new MusicSway()
  private mood = 0

  /** Tells that a beat of music sounds now. */
  beat() {
    this.music.beat()
  }

  /** @param mood -1 quiet to 1 cheerful. */
  update(delta: number, mood: number): BodyRotations {
    this.mood += (mood - this.mood) * (1 - Math.exp(-delta / MOOD_FOLLOW_SECONDS))
    const posture = moodPosture(this.mood)
    const { lean, nod } = this.music.update(delta)
    return {
      spine: { x: posture.spine, y: 0.045 * lean, z: 0.065 * lean },
      chest: { x: posture.chest + 0.02 * nod, y: 0, z: 0.045 * lean },
      // The head leans back toward the middle, so she keeps her eyes level.
      neck: { x: posture.neck + 0.03 * nod, y: 0, z: -0.035 * lean },
      head: { x: posture.head + 0.07 * nod, y: 0, z: posture.headTilt - 0.025 * lean },
    }
  }
}

export function addBodyRotations(a: BodyRotations, b: BodyRotations): BodyRotations {
  return Object.fromEntries(BODY_MOTION_BONES.map(bone => [bone, { x: a[bone].x + b[bone].x, y: a[bone].y + b[bone].y, z: a[bone].z + b[bone].z }])) as BodyRotations
}
