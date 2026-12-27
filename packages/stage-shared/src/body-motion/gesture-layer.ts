/** The parts of the body that a gesture can take from the idle clip. Hips, legs, and morphs always stay with the idle. */
export const GESTURE_GROUPS = ['head', 'torso', 'leftArm', 'rightArm'] as const

export type GestureGroup = typeof GESTURE_GROUPS[number]

/** The group of a VRM humanoid bone, or undefined for a bone that stays with the idle, for example `hips` or an eye. */
export function gestureGroupOfHumanBone(name: string): GestureGroup | undefined {
  if (name === 'neck' || name === 'head')
    return 'head'
  if (name === 'spine' || name === 'chest' || name === 'upperChest')
    return 'torso'
  if (/UpperLeg|LowerLeg|Foot|Toes|Eye/.test(name))
    return undefined
  if (name.startsWith('left'))
    return 'leftArm'
  if (name.startsWith('right'))
    return 'rightArm'
  return undefined
}

/** The part of a three.js `AnimationAction` that the layer uses, so this package needs no three.js dependency. */
export interface GestureLayerAction {
  reset: () => unknown
  play: () => unknown
  stop: () => unknown
  setEffectiveWeight: (weight: number) => unknown
}

/** What the layer needs from the animation runtime of a renderer. */
export interface GestureLayerAdapter<Clip, Action extends GestureLayerAction> {
  trackNames: (clip: Clip) => string[]
  duration: (clip: Clip) => number
  /** A clip with the tracks of `clip` that `keep` accepts. */
  subclip: (clip: Clip, name: string, keep: (trackName: string) => boolean) => Clip
  /** The group of the bone that a track moves, or undefined for a track that stays with the idle. */
  groupOfTrack: (trackName: string) => GestureGroup | undefined
  /** An action of the mixer that plays `clip` in a loop, or once and then holds its last frame. */
  action: (clip: Clip, loop: 'repeat' | 'once') => Action
}

type IdlePart = GestureGroup | 'base'

/**
 * An action whose weight moves to a target at a steady speed.
 *
 * The fades of three.js always start at a weight of 0 or 1. A fade that starts in the middle of another one jumps then,
 * and a gesture that replaces another gesture does that. So the layer moves the weights itself.
 */
class Fade<Action extends GestureLayerAction> {
  private target = 0
  private speed = Number.POSITIVE_INFINITY
  weight = 0

  constructor(readonly action: Action) {}

  /** Whether the action has no weight left and gets none. */
  get gone() {
    return this.weight === 0 && this.target === 0
  }

  /** Starts to move to `target`. A whole fade from 0 to 1 takes `seconds`, and 0 jumps there now. */
  to(target: number, seconds: number) {
    this.target = target
    this.speed = seconds > 0 ? 1 / seconds : Number.POSITIVE_INFINITY
    if (seconds <= 0)
      this.weight = target
    this.action.setEffectiveWeight(this.weight)
  }

  update(delta: number) {
    if (this.weight === this.target)
      return
    const step = this.speed * delta
    this.weight = this.weight < this.target ? Math.min(this.target, this.weight + step) : Math.max(this.target, this.weight - step)
    this.action.setEffectiveWeight(this.weight)
  }
}

interface PlayingGesture<Action extends GestureLayerAction> {
  fade: Fade<Action>
  groups: Set<GestureGroup>
  duration: number
  elapsed: number
  crossfade: number
}

/** The default cross-fade of a gesture, in seconds. */
export const GESTURE_CROSSFADE = 0.4

/**
 * Plays gestures over an idle clip, part by part.
 *
 * A three.js mixer has no bone mask. So the layer splits the idle clip into one action for each {@link GestureGroup}
 * and one for the rest. The actions start together, so they look like the one idle clip. A gesture fades out only the
 * idle actions of the parts that it moves, and fades them back when it ends. A nod then keeps the idle arms and legs.
 *
 * A gesture that ends or stops keeps its action until its fade ends, so the body moves on without a jump.
 *
 * Use when:
 * - A VRM or MMD renderer plays an `ACT` gesture while its idle clip keeps moving the rest of the body.
 */
export class GestureLayer<Clip, Action extends GestureLayerAction> {
  private readonly idle = new Map<IdlePart, Fade<Action>>()
  private gesture: PlayingGesture<Action> | undefined
  /** Actions that fade out: gestures that ended, and the parts of an earlier idle. They stop at a weight of 0. */
  private readonly leaving = new Set<Fade<Action>>()

  constructor(private readonly adapter: GestureLayerAdapter<Clip, Action>) {}

  /** Whether a gesture plays now. The fade back to the idle does not count. */
  get playing() {
    return !!this.gesture
  }

  /** How far the gesture is, and its weight from 0 to 1, for the parts of a gesture that the clip does not hold. */
  get progress(): { seconds: number, weight: number } | undefined {
    return this.gesture && { seconds: this.gesture.elapsed, weight: this.gesture.fade.weight }
  }

  /** Replaces the idle clip. The old idle fades out while the new one fades in. Without a clip, the idle stops. */
  setIdle(clip: Clip | undefined, crossfade = GESTURE_CROSSFADE) {
    this.stopGesture(crossfade)
    for (const part of this.idle.values())
      this.leave(part, crossfade)
    this.idle.clear()
    if (!clip)
      return

    for (const [part, partClip] of this.split(clip)) {
      const action = this.adapter.action(partClip, 'repeat')
      this.idle.set(part, this.takeBack(action) ?? new Fade(action))
    }
    this.fadeIdleIn(crossfade)
  }

  /** Fades the whole idle out, for a motion of the whole body. A gesture that plays stops too. */
  fadeIdleOut(crossfade = GESTURE_CROSSFADE) {
    this.stopGesture(crossfade)
    for (const part of this.idle.values())
      part.to(0, crossfade)
  }

  /** Starts the whole idle again from its start, after a motion of the whole body. */
  fadeIdleIn(crossfade = GESTURE_CROSSFADE) {
    for (const part of this.idle.values()) {
      part.action.reset()
      part.to(1, crossfade)
      part.action.play()
    }
  }

  /**
   * Plays `clip` once over the parts that its tracks move. A gesture that plays now fades out under it.
   *
   * @returns false when the clip moves no part that a gesture can take.
   */
  playGesture(clip: Clip, crossfade = GESTURE_CROSSFADE): boolean {
    const groups = new Set(this.adapter.trackNames(clip).map(this.adapter.groupOfTrack).filter(group => group !== undefined))
    if (groups.size === 0)
      return false
    this.stopGesture(crossfade)

    for (const group of groups)
      this.idle.get(group)?.to(0, crossfade)
    const action = this.adapter.action(clip, 'once')
    const fade = this.takeBack(action) ?? new Fade(action)
    action.reset()
    fade.to(1, crossfade)
    action.play()
    this.gesture = { fade, groups, duration: this.adapter.duration(clip), elapsed: 0, crossfade }
    return true
  }

  /** Fades the gesture out and its parts of the idle back in. */
  stopGesture(crossfade = GESTURE_CROSSFADE) {
    const gesture = this.gesture
    if (!gesture)
      return
    this.gesture = undefined
    this.leave(gesture.fade, crossfade)
    for (const group of gesture.groups)
      this.idle.get(group)?.to(1, crossfade)
  }

  /** Advances the gesture and the fades. Call it once each frame with the delta of the mixer, before the mixer. */
  update(delta: number) {
    for (const part of this.idle.values())
      part.update(delta)
    for (const fade of this.leaving) {
      fade.update(delta)
      if (fade.gone) {
        fade.action.stop()
        this.leaving.delete(fade)
      }
    }
    const gesture = this.gesture
    if (!gesture)
      return
    gesture.elapsed += delta
    gesture.fade.update(delta)
    // The fade back starts before the end, so the last frame of the gesture is the middle of the fade.
    if (gesture.elapsed >= gesture.duration - gesture.crossfade / 2)
      this.stopGesture(gesture.crossfade)
  }

  dispose() {
    this.gesture?.fade.action.stop()
    this.gesture = undefined
    for (const fade of [...this.idle.values(), ...this.leaving])
      fade.action.stop()
    this.idle.clear()
    this.leaving.clear()
  }

  private leave(fade: Fade<Action>, crossfade: number) {
    fade.to(0, crossfade)
    if (fade.gone)
      fade.action.stop()
    else
      this.leaving.add(fade)
  }

  /** The fade of an action that still leaves. A clip that plays again gives the same action, and it goes on from its weight. */
  private takeBack(action: Action) {
    for (const fade of this.leaving) {
      if (fade.action === action) {
        this.leaving.delete(fade)
        return fade
      }
    }
    return undefined
  }

  /** The idle clip in parts. A clip that moves no gesture part stays one clip. */
  private split(clip: Clip): Map<IdlePart, Clip> {
    const names = this.adapter.trackNames(clip)
    const groups = new Set(names.map(this.adapter.groupOfTrack).filter(group => group !== undefined))
    if (groups.size === 0)
      return new Map([['base', clip]])
    const parts = new Map<IdlePart, Clip>()
    for (const group of groups)
      parts.set(group, this.adapter.subclip(clip, `${group}`, name => this.adapter.groupOfTrack(name) === group))
    if (names.some(name => this.adapter.groupOfTrack(name) === undefined))
      parts.set('base', this.adapter.subclip(clip, 'base', name => this.adapter.groupOfTrack(name) === undefined))
    return parts
  }
}
