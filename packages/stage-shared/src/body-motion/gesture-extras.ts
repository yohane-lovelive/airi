import type { GestureFaceMorphs } from './gesture-face'
import type { GestureDefinition, GestureFace, GestureGaze, GestureProp } from './gestures'
import type { PropVector } from './hand-prop'

import { GestureFacePlayer } from './gesture-face'
import { handPropMatrix } from './hand-prop'

/** The points of the body that hold a thing, in the scene. */
export interface PropBody {
  leftHand: PropVector
  rightHand: PropVector
  head: PropVector
  leftShoulder: PropVector
  rightShoulder: PropVector
}

/** What {@link GestureExtras} needs from a renderer. */
export interface GestureExtrasAdapter<Prop> {
  morphs: GestureFaceMorphs
  /** The points of the body now, or undefined when the model has no such bones. It then holds nothing. */
  body: () => PropBody | undefined
  /** Adds the thing to the scene. */
  addProp: (kind: GestureProp['kind']) => Prop
  /** Moves the thing. The matrix has 16 numbers in columns, as `Matrix4.fromArray` of three.js reads them. */
  moveProp: (prop: Prop, matrix: number[]) => void
  removeProp: (prop: Prop) => void
}

/** A thing grows and shrinks for this long, so it does not pop into the hands. */
const PROP_GROW_SECONDS = 0.25

/**
 * Shows the parts of a gesture that its clip does not hold: the eyelids, the mouth, and a thing in the hands.
 *
 * It owns the thing while the gesture plays. When the gesture ends, stops, or gives way to another one, the thing leaves
 * the scene and the morphs go back to the blink and the lip sync.
 *
 * Call `play` with each gesture that starts, and `update` once each frame after the bones and the morphs of the frame.
 */
export class GestureExtras<Prop> {
  private readonly face = new GestureFacePlayer()
  private gesture: { face?: GestureFace, prop?: GestureProp, gaze?: GestureGaze, hands: readonly ('leftHand' | 'rightHand')[] } | undefined
  private prop: Prop | undefined

  constructor(private readonly adapter: GestureExtrasAdapter<Prop>) {}

  /** Where she looks now instead of at the pointer. Undefined when she follows the pointer. */
  get gaze() {
    return this.gesture?.gaze
  }

  /** Takes the gesture that starts now. Undefined for a clip without a face or a thing, for example an imported one. */
  play(gesture: GestureDefinition | undefined) {
    this.dropProp()
    this.gesture = gesture && {
      face: gesture.face,
      prop: gesture.prop,
      gaze: gesture.gaze,
      // The hands of the arms that the gesture moves hold the thing.
      hands: (['left', 'right'] as const).filter(side => `${side}UpperArm` in gesture.tracks).map(side => `${side}Hand` as const),
    }
  }

  /** @param progress The progress of the gesture layer. Undefined when no gesture plays. */
  update(progress: { seconds: number, weight: number } | undefined) {
    if (!progress)
      this.gesture = undefined
    this.face.update(progress && this.gesture?.face && { face: this.gesture.face, ...progress }, this.adapter.morphs)
    this.updateProp(progress?.seconds)
  }

  dispose() {
    this.dropProp()
    this.gesture = undefined
  }

  private updateProp(seconds: number | undefined) {
    const { prop, hands } = this.gesture ?? {}
    const body = prop && hands && seconds !== undefined && seconds > prop.from && seconds < prop.to ? this.adapter.body() : undefined
    if (!prop || !hands || seconds === undefined || !body) {
      this.dropProp()
      return
    }
    this.prop ??= this.adapter.addProp(prop.kind)
    const grown = Math.min(1, (seconds - prop.from) / PROP_GROW_SECONDS, (prop.to - seconds) / PROP_GROW_SECONDS)
    this.adapter.moveProp(this.prop, handPropMatrix({ ...body, hands: hands.map(hand => body[hand]) }, grown))
  }

  private dropProp() {
    if (this.prop !== undefined)
      this.adapter.removeProp(this.prop)
    this.prop = undefined
  }
}
