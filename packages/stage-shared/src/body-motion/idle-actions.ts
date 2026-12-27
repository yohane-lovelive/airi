import type { AmountKey, GestureDefinition, GestureGaze, GestureKey, HandPropKind } from './gestures'

import { fingerCurl, LEFT_ARM_DOWN, RIGHT_ARM_DOWN } from './gestures'

type Angles = readonly [x: number, y: number, z: number]

/** The angles of a bone at the side of the idle, where an action starts and ends. */
function restOf(bone: string): Angles {
  if (bone === 'leftUpperArm')
    return [0, 0, LEFT_ARM_DOWN]
  if (bone === 'rightUpperArm')
    return [0, 0, RIGHT_ARM_DOWN]
  return [0, 0, 0]
}

/** An action of a few seconds. The keys leave out the start and the end, which are the rest of each bone. */
interface Moment {
  description: string
  duration: number
  keys: Readonly<Record<string, readonly GestureKey[]>>
  face?: GestureDefinition['face']
  gaze?: GestureGaze
}

/**
 * An action that goes on: she takes the pose, repeats a loop in it, and leaves it. The first and the last key of a loop
 * are the same, so the loops join.
 */
interface Pastime {
  description: string
  enterSeconds: number
  loopSeconds: number
  exitSeconds: number
  loop: Readonly<Record<string, readonly GestureKey[]>>
  eyesClosed?: readonly AmountKey[]
  prop?: HandPropKind
  gaze?: GestureGaze
}

/** A key at one time that holds until another time. */
function held(from: number, to: number, angles: Angles): GestureKey[] {
  return [[from, ...angles], [to, ...angles]]
}

const MOMENTS = {
  'stretch': {
    description: 'Stretches both arms up with closed eyes.',
    duration: 5.2,
    keys: {
      leftUpperArm: [[1.4, 0, -18, 58], [2.4, 0, -10, 68], [3.4, 0, -10, 70]],
      rightUpperArm: [[1.4, 0, 18, -58], [2.4, 0, 10, -68], [3.4, 0, 10, -70]],
      leftLowerArm: [[1.4, 0, 0, 55], [2.4, 0, 0, 35], [3.4, 0, 0, 30]],
      rightLowerArm: [[1.4, 0, 0, -55], [2.4, 0, 0, -35], [3.4, 0, 0, -30]],
      spine: [[2.4, -7, 0, 0], [3.4, -7, 0, 3]],
      chest: [[2.4, -7, 0, 0], [3.4, -7, 0, 3]],
      head: [[2.4, -12, 0, 0], [3.4, -10, 0, 0]],
    },
    face: { eyesClosed: [[1.2, 0], [1.8, 1], [3.5, 1], [4, 0]] },
  },
  'yawn': {
    description: 'Yawns behind the right hand.',
    duration: 4.8,
    keys: {
      rightUpperArm: held(1, 3.5, [-14, 53, 44]),
      rightLowerArm: held(1, 3.5, [-16, 141, 0]),
      rightHand: held(1, 3.5, [0, 16, -16]),
      head: [[1, 4, 0, 0], [2, -10, 0, 4], [3.3, -8, 0, 4]],
      chest: [[2, -5, 0, 0], [3.3, -4, 0, 0]],
      ...fingerCurl('right', [[1, 30], [3.5, 30]]),
    },
    face: {
      eyesClosed: [[1, 0], [1.7, 0.9], [3.3, 1], [3.9, 0]],
      mouthOpen: [[0.9, 0], [1.8, 0.8], [2.9, 0.8], [3.4, 0]],
    },
  },
  'look-around': {
    description: 'Looks to one side and to the other.',
    duration: 7,
    keys: {
      neck: [[1, 0, 20, 0], [2.6, -4, 22, 0], [3.8, 0, -18, 0], [5.6, -5, -22, 0]],
      head: [[1, 0, 26, 3], [2.6, -8, 30, 5], [3.8, 0, -24, -3], [5.6, -8, -28, -5]],
      spine: [[1, 0, 8, 0], [2.6, 0, 9, 0], [3.8, 0, -7, 0], [5.6, 0, -9, 0]],
    },
    gaze: 'free',
  },
  'glance': {
    description: 'Looks at something at the side for a moment.',
    duration: 2.8,
    keys: {
      neck: held(0.4, 1.9, [0, 16, 0]),
      head: held(0.4, 1.9, [4, 24, 3]),
      spine: held(0.5, 1.9, [0, 6, 0]),
    },
    gaze: 'free',
  },
  'peek': {
    description: 'Leans forward and looks at the owner, worried.',
    duration: 5.5,
    keys: {
      spine: held(0.9, 4.4, [14, 0, 8]),
      chest: held(0.9, 4.4, [6, 0, 5]),
      neck: held(0.9, 4.4, [-6, 0, 5]),
      head: held(0.9, 4.4, [-10, 0, 10]),
    },
  },
  'wake': {
    description: 'Wakes with a start and looks around.',
    duration: 2.6,
    keys: {
      neck: [[0.25, -6, 0, 0], [0.8, 0, 12, 0], [1.6, 0, -10, 0]],
      head: [[0.25, -10, 0, 0], [0.8, 0, 16, 0], [1.6, 0, -14, 0]],
      chest: [[0.25, -5, 0, 0], [0.9, 0, 0, 0]],
    },
  },
} as const satisfies Record<string, Moment>

const PASTIMES = {
  'read': {
    description: 'Reads a book and turns its pages.',
    enterSeconds: 1.2,
    loopSeconds: 9,
    exitSeconds: 1.2,
    loop: {
      leftUpperArm: held(0, 9, [0, -28, -62]),
      rightUpperArm: held(0, 9, [0, 28, 62]),
      leftLowerArm: held(0, 9, [0, -98, 0]),
      // The right hand turns a page near the end of each loop.
      rightLowerArm: [[0, 0, 98, 0], [6.8, 0, 98, 0], [7.3, 0, 90, -6], [7.9, 0, 112, -4], [8.4, 0, 98, 0], [9, 0, 98, 0]],
      neck: held(0, 9, [8, 0, 0]),
      head: [[0, 20, 5, 0], [3, 22, -2, 0], [6.4, 23, -5, 2], [7.6, 20, 2, 0], [9, 20, 5, 0]],
      ...fingerCurl('left', [[0, 45], [9, 45]]),
      ...fingerCurl('right', [[0, 45], [9, 45]]),
    },
    prop: 'book',
    gaze: 'down',
  },
  'phone': {
    description: 'Looks at a phone in the right hand.',
    enterSeconds: 1,
    loopSeconds: 7,
    exitSeconds: 1,
    loop: {
      rightUpperArm: held(0, 7, [0, 34, 60]),
      rightLowerArm: held(0, 7, [0, 108, 0]),
      neck: held(0, 7, [8, -5, 0]),
      head: [[0, 15, -8, 0], [2.4, 17, -6, 4], [4.6, 14, -9, 5], [5.4, 15, -8, 0], [7, 15, -8, 0]],
      ...fingerCurl('right', [[0, 40], [7, 40]]),
    },
    prop: 'phone',
    gaze: 'down',
  },
  'hands-behind': {
    description: 'Sways with the hands behind the back.',
    enterSeconds: 1,
    loopSeconds: 4,
    exitSeconds: 1,
    loop: {
      leftUpperArm: held(0, 4, [0, 28, -68]),
      rightUpperArm: held(0, 4, [0, -28, 68]),
      leftLowerArm: held(0, 4, [0, 0, -34]),
      rightLowerArm: held(0, 4, [0, 0, 34]),
      spine: [[0, 0, 0, 0], [1, 0, 0, 4], [3, 0, 0, -4], [4, 0, 0, 0]],
      head: [[0, 0, 0, 0], [1, 0, 0, 6], [3, 0, 0, -6], [4, 0, 0, 0]],
    },
  },
  'hum': {
    description: 'Hums a tune with closed eyes and sways to it.',
    enterSeconds: 0.8,
    loopSeconds: 2.4,
    exitSeconds: 0.8,
    loop: {
      spine: [[0, 0, 0, 0], [0.6, 0, 3, 4], [1.8, 0, -3, -4], [2.4, 0, 0, 0]],
      head: [[0, 2, 0, 0], [0.6, 4, 4, 8], [1.2, 2, 0, 0], [1.8, 4, -4, -8], [2.4, 2, 0, 0]],
    },
    eyesClosed: [[0, 1], [2.4, 1]],
    gaze: 'free',
  },
  'doze': {
    description: 'Falls asleep while standing, and nods.',
    enterSeconds: 2.5,
    loopSeconds: 9,
    exitSeconds: 0.6,
    loop: {
      neck: [[0, 10, 0, 2], [2, 16, 0, 3], [2.5, 7, 0, 1], [6, 15, 0, 3], [9, 10, 0, 2]],
      head: [[0, 14, 0, 4], [2, 22, 0, 7], [2.5, 9, 0, 3], [6, 21, 0, 7], [9, 14, 0, 4]],
      spine: [[0, 4, 0, 1], [2, 5, 0, 1], [2.5, 2, 0, 0], [6, 5, 0, 2], [9, 4, 0, 1]],
    },
    eyesClosed: [[0, 1], [2.3, 1], [2.6, 0.6], [3.2, 1], [9, 1]],
    gaze: 'free',
  },
} as const satisfies Record<string, Pastime>

/** The actions that she does without words. A moment takes a few seconds, and a pastime goes on. */
export type IdleActionId = keyof typeof MOMENTS | keyof typeof PASTIMES

/** The keys of a bone with its rest at the start and at the end. */
function withRest(bone: string, duration: number, keys: readonly GestureKey[]): GestureKey[] {
  const rest = restOf(bone)
  return [[0, ...rest], ...keys, [duration, ...rest]]
}

function momentGesture(id: string, moment: Moment): GestureDefinition {
  return {
    id,
    description: moment.description,
    tags: [],
    duration: moment.duration,
    tracks: Object.fromEntries(Object.entries(moment.keys).map(([bone, keys]) => [bone, withRest(bone, moment.duration, keys)])),
    ...(moment.face ? { face: moment.face } : {}),
    ...(moment.gaze ? { gaze: moment.gaze } : {}),
  }
}

/** Repeats the keys of one loop. The last key of a loop is the first key of the next one, so it goes in once. */
function repeated<Key>(keys: readonly Key[], count: number, at: (key: Key, loop: number) => Key): Key[] {
  return Array.from({ length: count }, (_, loop) => keys.slice(loop ? 1 : 0).map(key => at(key, loop))).flat()
}

function pastimeGesture(id: string, pastime: Pastime, seconds: number): GestureDefinition {
  const { enterSeconds, loopSeconds, exitSeconds } = pastime
  const count = Math.max(1, Math.round((seconds - enterSeconds - exitSeconds) / loopSeconds))
  const loopEnd = enterSeconds + count * loopSeconds
  const poseAt = ([time, x, y, z]: GestureKey, loop: number): GestureKey => [enterSeconds + loop * loopSeconds + time, x, y, z]
  const amountAt = ([time, amount]: AmountKey, loop: number): AmountKey => [enterSeconds + loop * loopSeconds + time, amount]
  const duration = loopEnd + exitSeconds
  return {
    // A renderer keeps the clip of a gesture by its id, and each count of loops is another clip.
    id: `${id}:${count}`,
    description: pastime.description,
    tags: [],
    duration,
    tracks: Object.fromEntries(Object.entries(pastime.loop).map(([bone, keys]) => [bone, withRest(bone, duration, repeated(keys, count, poseAt))])),
    ...(pastime.eyesClosed
      ? { face: { eyesClosed: [[0, 0], ...repeated(pastime.eyesClosed, count, amountAt), [duration, 0]] } }
      : {}),
    // The hands reach the pose at the end of the enter time, so the thing appears just before it.
    ...(pastime.prop ? { prop: { kind: pastime.prop, from: enterSeconds * 0.7, to: duration - exitSeconds * 0.7 } } : {}),
    ...(pastime.gaze ? { gaze: pastime.gaze } : {}),
  }
}

/**
 * The gesture of an idle action. `seconds` is how long a pastime goes on, for example a read of a minute. The gesture has
 * whole loops, so it lasts about this long. A moment has its own length.
 */
export function idleActionGesture(id: IdleActionId, seconds = 0): GestureDefinition {
  if (id in PASTIMES)
    return pastimeGesture(id, PASTIMES[id as keyof typeof PASTIMES], seconds)
  return momentGesture(id, MOMENTS[id as keyof typeof MOMENTS])
}

const OTHER_SIDE: Readonly<Record<string, string>> = { left: 'right', right: 'left' }

/** The same gesture to the other side, so one action has two forms. A left arm does what the right arm did. */
export function mirroredGesture(gesture: GestureDefinition): GestureDefinition {
  return {
    ...gesture,
    id: `${gesture.id}:mirrored`,
    tracks: Object.fromEntries(Object.entries(gesture.tracks).map(([bone, keys]) => [
      bone.replace(/^(?:left|right)/, side => OTHER_SIDE[side]),
      // A mirror at the middle plane of the body keeps the turn about X and turns the other two around.
      keys.map(([time, x, y, z]): GestureKey => [time, x, -y, -z]),
    ])),
  }
}
