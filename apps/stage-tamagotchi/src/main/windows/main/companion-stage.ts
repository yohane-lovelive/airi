import type { Companion } from './companion'

/** A stage that draws the character in a window of its own, for example the Unity stage. */
export interface CompanionStage {
  getStatus: () => { state: string }
  /** Starts the stage as at its last start. */
  startAgain: () => Promise<unknown>
  stop: () => Promise<unknown>
  subscribe: (listener: (status: { state: string }) => void) => () => void
}

/**
 * Closes the window of a stage while the character is away, and opens it again when she comes back.
 *
 * A start of a player takes seconds, and the owner can put her away and bring her back faster than that. So the changes
 * run one after another, and each one follows the newest state.
 *
 * The owner can also start a stage in the settings while she is away. That calls her back, because a character on a
 * stage has to speak and listen.
 *
 * @returns A function that ends this.
 */
export function followCompanion(companion: Companion, stage: CompanionStage, onError: (error: unknown) => void): () => void {
  let startsAgain = false
  let following = false
  let queue: Promise<void> = Promise.resolve()

  async function follow() {
    const { state } = stage.getStatus()
    following = true
    try {
      if (!companion.shown && (state === 'running' || state === 'starting')) {
        startsAgain = true
        await stage.stop()
      }
      else if (companion.shown && startsAgain) {
        startsAgain = false
        await stage.startAgain()
      }
    }
    finally {
      following = false
    }
  }

  const stops = [
    companion.onChange(() => {
      queue = queue.then(follow).catch(onError)
    }),
    stage.subscribe(({ state }) => {
      if (state === 'starting' && !following && !companion.shown)
        companion.show()
    }),
  ]
  return () => stops.forEach(stop => stop())
}
