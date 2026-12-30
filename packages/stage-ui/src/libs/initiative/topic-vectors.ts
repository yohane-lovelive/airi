import type { TopicSimilarity } from '@proj-airi/core-agent'

import { bigramSimilarity, scaledCosine } from '@proj-airi/core-agent'
import { delay } from 'es-toolkit'

import { EMBED_STEP_TEXTS } from '../memory-recall'

/** How the last comparison of topics worked: by label vectors from the server, or by shared character pairs. */
export type TopicSimilarityMode = 'vectors' | 'characters'

export interface TopicVectorsOptions {
  /** Embeds short texts in order. It throws when the server cannot answer. */
  embed: (texts: string[], signal: AbortSignal) => Promise<number[][]>
  /** Tells that the device needs its processor, for example for speech. No request starts then. The default is never. */
  busy?: () => boolean
  /** @default 500 */
  capacity?: number
  /** A turn waits this long for its vectors. The requests go on after it, for the next turn. @default 1_500 */
  waitMs?: number
  /** One request gives up after this time. @default 10_000 */
  timeoutMs?: number
}

/** The embed route takes texts of 200 characters at most. */
const TEXT_LIMIT = 200

function keyOf(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT)
}

/**
 * Keeps the vectors of recent topic labels and seeds, so the policy can compare topics by meaning.
 *
 * The policy compares topics with a synchronous function. So a turn first calls {@link prepare} with the texts that it
 * compares, and then passes {@link similarity}. A pair without both vectors falls back to character pairs, on the same
 * scale.
 *
 * Use when:
 * - The initiative runner finds the current thread, draws seeds, and measures variety.
 */
export class TopicVectors {
  private readonly vectors = new Map<string, number[]>()
  /** The texts that the running requests still embed. */
  private missing: string[] = []
  private requests: Promise<void> | undefined
  private readonly capacity: number
  private readonly waitMs: number
  private readonly timeoutMs: number
  private mode: TopicSimilarityMode = 'characters'

  constructor(private readonly options: TopicVectorsOptions) {
    this.capacity = options.capacity ?? 500
    this.waitMs = options.waitMs ?? 1_500
    this.timeoutMs = options.timeoutMs ?? 10_000
  }

  /** How the last turn compared topics. */
  get lastMode() {
    return this.mode
  }

  /**
   * Embeds the texts that have no vector yet, in small requests, one after the other. It resolves after `waitMs` at
   * the latest. A text without a vector then compares by character pairs, and a later turn uses its vector.
   */
  async prepare(texts: readonly string[]) {
    const keys = [...new Set(texts.map(keyOf).filter(Boolean))]
    const missing = keys.filter(key => !this.vectors.has(key))
    if (missing.length) {
      // The texts of this turn come first, because the turn waits for them.
      this.missing = [...new Set([...missing, ...this.missing])]
      this.requests ??= this.embedMissing().finally(() => {
        this.requests = undefined
      })
      await Promise.race([this.requests, delay(this.waitMs)])
    }
    // Recently used texts move to the end, so the oldest ones leave first.
    for (const key of keys) {
      const vector = this.vectors.get(key)
      if (vector) {
        this.vectors.delete(key)
        this.vectors.set(key, vector)
      }
    }
    for (const key of this.vectors.keys()) {
      if (this.vectors.size <= this.capacity)
        break
      this.vectors.delete(key)
    }
    this.mode = keys.length > 0 && keys.every(key => this.vectors.has(key)) ? 'vectors' : 'characters'
  }

  /** A failure or a busy device ends the requests. The texts without a vector wait for the next turn that has them. */
  private async embedMissing() {
    while (this.missing.length && !this.options.busy?.()) {
      const step = this.missing.slice(0, EMBED_STEP_TEXTS)
      const embedded = await this.options.embed(step, AbortSignal.timeout(this.timeoutMs)).catch(() => undefined)
      if (!embedded)
        break
      for (const [index, key] of step.entries())
        this.vectors.set(key, embedded[index])
      this.missing = this.missing.filter(key => !this.vectors.has(key))
    }
    this.missing = []
  }

  /** The similarity of two topics on the scale of character pairs. */
  readonly similarity: TopicSimilarity = (left, right) => {
    const leftVector = this.vectors.get(keyOf(left))
    const rightVector = this.vectors.get(keyOf(right))
    return leftVector && rightVector ? scaledCosine(leftVector, rightVector) : bigramSimilarity(left, right)
  }
}
