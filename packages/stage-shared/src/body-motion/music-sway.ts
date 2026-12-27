/** Tuning of the sway. */
const SWAY = {
  /** Music starts the sway after this many beats, so a few loud sounds do not. */
  minBeats: 5,
  keptBeats: 9,
  /** A second beat within this time is an echo of the first one. */
  echoSeconds: 0.25,
  /** She moves with a beat of this length. A faster beat counts double, and a slower one counts half. */
  beatSeconds: { min: 0.4, max: 0.85 },
  /** A gap fits the beat when it is this close to a whole count of beats. */
  tolerance: 0.15,
  /** This share of the gaps must fit. Speech and the sounds of a game do not keep time. */
  regularShare: 0.7,
  /** Without a beat for this long, the music is over. */
  silenceSeconds: 3,
  /** How fast each beat pulls her back into time. */
  follow: 0.3,
  startSeconds: 1.5,
  stopSeconds: 0.8,
} as const

export interface MusicSwayPose {
  /** -1 left to 1 right. It reaches a side on each beat. */
  lean: number
  /** 0 to 1. It is 1 on each beat. */
  nod: number
}

/**
 * Keeps time with music from the beats that a detector hears. It keeps on through a missed beat, and it stays still for
 * sounds without a rhythm.
 *
 * Use when:
 * - A 3D model moves with the music that plays on the device.
 */
export class MusicSway {
  private time = 0
  /** The times of the newest beats, oldest first. */
  private beats: number[] = []
  private beatSeconds: number | undefined
  /** Beats since the sway started. A whole number is the moment of a beat. */
  private phase = 0
  private strength = 0

  /** Tells that a beat sounds now. */
  beat() {
    const last = this.beats.at(-1)
    if (last !== undefined && this.time - last < SWAY.echoSeconds)
      return
    if (last !== undefined && this.time - last > SWAY.silenceSeconds)
      this.beats = []
    this.beats = [...this.beats, this.time].slice(-SWAY.keptBeats)
    this.beatSeconds = this.readBeatSeconds()
    this.phase += (Math.round(this.phase) - this.phase) * SWAY.follow
  }

  update(delta: number): MusicSwayPose {
    this.time += delta
    const last = this.beats.at(-1)
    if (last !== undefined && this.time - last > SWAY.silenceSeconds) {
      this.beats = []
      this.beatSeconds = undefined
    }
    const [target, seconds] = this.beatSeconds ? [1, SWAY.startSeconds] : [0, SWAY.stopSeconds]
    this.strength += (target - this.strength) * (1 - Math.exp(-delta / seconds))
    this.phase += delta / (this.beatSeconds ?? SWAY.beatSeconds.max)
    return {
      lean: Math.cos(this.phase * Math.PI) * this.strength,
      nod: (0.5 + 0.5 * Math.cos(this.phase * Math.PI * 2)) ** 2 * this.strength,
    }
  }

  /** The length of one beat, or undefined while the beats keep no time. */
  private readBeatSeconds() {
    if (this.beats.length < SWAY.minBeats)
      return undefined
    const gaps = this.beats.slice(1).map((time, index) => time - this.beats[index])
    let beat = gaps.toSorted((a, b) => a - b)[Math.floor(gaps.length / 2)]
    while (beat < SWAY.beatSeconds.min)
      beat *= 2
    while (beat > SWAY.beatSeconds.max)
      beat /= 2
    // A detector misses beats and hears half beats, so a gap can be any whole count of half beats.
    const regular = gaps.filter((gap) => {
      const halves = gap / beat * 2
      return Math.abs(halves - Math.round(halves)) <= SWAY.tolerance * 2 && Math.round(halves) > 0
    })
    return regular.length / gaps.length >= SWAY.regularShare ? beat : undefined
  }
}
