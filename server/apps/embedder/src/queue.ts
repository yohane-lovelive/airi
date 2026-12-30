import type { TextEmbedder } from './model'
import type { EmbeddingTask } from './prefix'

/** One step of the model holds this many texts. A step takes about 1 second on one thread of an Intel N100. */
export const STEP_TEXTS = 4

/**
 * Runs the texts of all callers in small steps, one step at a time.
 *
 * - A large import cannot run two batches at once on the CPU.
 * - Callers take turns between steps, so the search of a reply does not wait for a large batch.
 * - A caller that left gets no other step. Its promise then rejects with the reason of its signal.
 *
 * Use when:
 * - Several requests share one model on a CPU.
 */
export class EmbeddingQueue implements TextEmbedder {
  private last: Promise<unknown> = Promise.resolve()

  constructor(private readonly model: TextEmbedder) {}

  async embed(texts: readonly string[], task: EmbeddingTask, signal?: AbortSignal) {
    const vectors: number[][] = []
    for (let start = 0; start < texts.length; start += STEP_TEXTS)
      vectors.push(...await this.runStep(texts.slice(start, start + STEP_TEXTS), task, signal))
    return vectors
  }

  private runStep(texts: readonly string[], task: EmbeddingTask, signal?: AbortSignal) {
    const step = this.last.catch(() => {}).then(() => {
      signal?.throwIfAborted()
      return this.model.embed(texts, task)
    })
    this.last = step
    return step
  }
}
