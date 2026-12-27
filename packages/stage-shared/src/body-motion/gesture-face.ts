import type { AmountKey, GestureFace } from './gestures'

/** The amount of a row of keys at a time. It moves straight from key to key, and holds the first and the last one. */
function amountAt(keys: readonly AmountKey[] | undefined, seconds: number) {
  if (!keys?.length)
    return 0
  const next = keys.findIndex(([time]) => time > seconds)
  if (next === 0)
    return keys[0][1]
  if (next < 0)
    return keys.at(-1)![1]
  const [fromTime, from] = keys[next - 1]
  const [toTime, to] = keys[next]
  return from + (to - from) * (seconds - fromTime) / (toTime - fromTime)
}

/** The morphs that a face of a gesture writes, as a renderer names them. Each takes a weight from 0 to 1. */
export interface GestureFaceMorphs {
  eyesClosed: (weight: number) => void
  mouthOpen: (weight: number) => void
}

/**
 * Shows the face of a gesture on a model, for example the closed eyes of a sleep.
 *
 * The blink and the lip sync own the same morphs. So it writes a morph only while the gesture moves it, and gives it
 * back at 0 once. Call it after the blink, the lip sync, and the emotion of the frame.
 */
export class GestureFacePlayer {
  private readonly held = { eyesClosed: false, mouthOpen: false }

  /**
   * @param playing The face and the progress of the gesture that plays now. Undefined without one.
   * @param morphs Where the weights go.
   */
  update(playing: { face: GestureFace, seconds: number, weight: number } | undefined, morphs: GestureFaceMorphs) {
    for (const part of ['eyesClosed', 'mouthOpen'] as const) {
      const weight = playing ? amountAt(playing.face[part], playing.seconds) * playing.weight : 0
      if (weight > 0 || this.held[part])
        morphs[part](weight)
      this.held[part] = weight > 0
    }
  }
}
