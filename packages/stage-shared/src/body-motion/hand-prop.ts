import type { HandPropKind } from './gestures'

/** A point or a direction in the space of the scene. */
export type PropVector = readonly [x: number, y: number, z: number]

/**
 * A flat box of a thing in the hands. Its frame has +X to the right hand of the reader, +Y up, and +Z to the face of the reader.
 * Lengths are shares of the width between the shoulders, so the thing fits each model.
 */
export interface HandPropPart {
  size: PropVector
  position: PropVector
  /** The turn about +Y, in degrees. The two halves of an open book lean to each other. */
  turn: number
  /** A color as `0xRRGGBB`. */
  color: number
}

const BOOK_HALF = { width: 0.42, height: 0.56, lean: 16 }

/** The boxes of a thing. A renderer draws them without light, as toon models have no soft shade either. */
export function handPropParts(kind: HandPropKind): HandPropPart[] {
  if (kind === 'phone') {
    return [
      { size: [0.27, 0.54, 0.03], position: [0, 0.12, 0], turn: 0, color: 0xCFCBD8 },
      { size: [0.24, 0.49, 0.006], position: [0, 0.12, 0.018], turn: 0, color: 0xBFE3FF },
      { size: [0.07, 0.07, 0.01], position: [0.07, 0.31, -0.017], turn: 0, color: 0x3A3F4D },
    ]
  }
  return [-1, 1].flatMap((side): HandPropPart[] => {
    const x = side * BOOK_HALF.width / 2
    return [
      { size: [BOOK_HALF.width, BOOK_HALF.height, 0.02], position: [x, 0, 0], turn: -side * BOOK_HALF.lean, color: 0x9C3F4A },
      { size: [BOOK_HALF.width * 0.94, BOOK_HALF.height * 0.93, 0.03], position: [x * 0.97, 0, 0.022], turn: -side * BOOK_HALF.lean, color: 0xF6F0E2 },
    ]
  })
}

const sub = (a: PropVector, b: PropVector): PropVector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: PropVector, b: PropVector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: PropVector, b: PropVector): PropVector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const along = (a: PropVector, b: PropVector, distance: number): PropVector => [a[0] + b[0] * distance, a[1] + b[1] * distance, a[2] + b[2] * distance]
const scaled = (a: PropVector, factor: number): PropVector => [a[0] * factor, a[1] * factor, a[2] * factor]
const unit = (a: PropVector) => scaled(a, 1 / (Math.hypot(...a) || 1))

/**
 * The place, the turn, and the size of a thing in the hands, so it stays in them while the arms move, and faces the head.
 *
 * The body gives its points in the scene. `hands` are the hands that hold the thing: both for a book, and one for a
 * phone. `grown` is the share of the full size, from 0 to 1.
 *
 * @returns the 16 numbers of a matrix, column by column: right, up, to the face, and the position.
 */
export function handPropMatrix(body: { hands: readonly PropVector[], head: PropVector, leftShoulder: PropVector, rightShoulder: PropVector }, grown = 1): number[] {
  const shoulderLine = sub(body.rightShoulder, body.leftShoulder)
  const width = Math.hypot(...shoulderLine)
  const middle = body.hands.reduce<PropVector>((sum, hand) => along(sum, hand, 1 / body.hands.length), [0, 0, 0])
  const toFace = unit(sub(body.head, middle))
  // The line of the shoulders without its part toward the face, so the axes stay at right angles.
  const right = unit(along(shoulderLine, toFace, -dot(shoulderLine, toFace)))
  const up = cross(toFace, right)
  const position = along(middle, toFace, width * 0.1)
  // A matrix with a size of 0 has no inverse, and a renderer needs one for the normals.
  const size = width * Math.max(grown, 0.001)
  return [...[right, up, toFace].flatMap(([x, y, z]) => [x * size, y * size, z * size, 0]), ...position, 1]
}
