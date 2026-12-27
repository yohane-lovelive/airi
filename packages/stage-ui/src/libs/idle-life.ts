import type { IdleLifeAction } from '@proj-airi/core-agent'
import type { GestureDefinition } from '@proj-airi/stage-shared/body-motion'

import type { EmotionPayload } from '../constants/emotions'

import { BUILT_IN_GESTURES, idleActionGesture, mirroredGesture } from '@proj-airi/stage-shared/body-motion'

import { Emotion } from '../constants/emotions'

/** These actions look the same to the other side, so each play draws one side. */
const TWO_SIDED: ReadonlySet<IdleLifeAction> = new Set(['yawn', 'look-around', 'glance', 'peek', 'phone', 'tilt-head', 'wave'])

/** The face of an action that has one. The others keep the face of now. */
const EMOTIONS: Partial<Record<IdleLifeAction, EmotionPayload>> = {
  wave: { name: Emotion.Happy, intensity: 0.7 },
  peek: { name: Emotion.Sad, intensity: 0.5 },
  wake: { name: Emotion.Surprise, intensity: 0.4 },
}

function gestureOf(action: IdleLifeAction, seconds: number): GestureDefinition | undefined {
  switch (action) {
    case 'wave':
    case 'tilt-head':
    case 'cross-arms':
      return BUILT_IN_GESTURES.find(gesture => gesture.id === action)
    default:
      return idleActionGesture(action, seconds)
  }
}

/**
 * The motion and the face of an action that the policy of the silent life chose.
 *
 * @param action The chosen action.
 * @param seconds How long a pastime goes on. A short action has its own length.
 * @param random Draws the side of an action that has two.
 */
export function idleLifeMotion(action: IdleLifeAction, seconds: number, random: () => number): { gesture: GestureDefinition, emotion?: EmotionPayload } | undefined {
  const gesture = gestureOf(action, seconds)
  if (!gesture)
    return undefined
  return {
    gesture: TWO_SIDED.has(action) && random() < 0.5 ? mirroredGesture(gesture) : gesture,
    emotion: EMOTIONS[action],
  }
}
