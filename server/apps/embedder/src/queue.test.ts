import type { EmbeddingTask } from './prefix'

import { describe, expect, it } from 'vitest'

import { EmbeddingQueue, STEP_TEXTS } from './queue'

/** A model that records its steps. Each step waits until the test finishes it. */
function manualModel() {
  const steps: { texts: readonly string[], finish: () => void }[] = []
  const embed = (texts: readonly string[], _task: EmbeddingTask) => new Promise<number[][]>((resolve) => {
    steps.push({ texts, finish: () => resolve(texts.map(text => [text.length])) })
  })
  return { steps, model: { embed } }
}

function texts(count: number) {
  return Array.from({ length: count }, (_, index) => 'x'.repeat(index + 1))
}

describe('embeddingQueue', () => {
  it('embeds a batch in steps, and returns the vectors in the order of the texts', async () => {
    const { steps, model } = manualModel()
    const result = new EmbeddingQueue(model).embed(texts(STEP_TEXTS + 1), 'query')

    await expect.poll(() => steps.length).toBe(1)
    expect(steps[0].texts).toHaveLength(STEP_TEXTS)
    steps[0].finish()
    await expect.poll(() => steps.length).toBe(2)
    steps[1].finish()

    expect(await result).toEqual(texts(STEP_TEXTS + 1).map(text => [text.length]))
  })

  // ROOT CAUSE:
  //
  // A batch of 32 texts ran as one step of up to 16 seconds on an Intel N100. A memory search of a reply waited behind
  // it and gave up.
  //
  // We fixed this with small steps. A search now waits for one step.
  it('runs the search of another caller between two steps of a batch', async () => {
    const { steps, model } = manualModel()
    const queue = new EmbeddingQueue(model)
    const batch = queue.embed(texts(STEP_TEXTS * 2), 'document')
    const search = queue.embed(['search'], 'query')

    await expect.poll(() => steps.length).toBe(1)
    steps[0].finish()
    await expect.poll(() => steps.length).toBe(2)
    expect(steps[1].texts).toEqual(['search'])
    steps[1].finish()
    expect(await search).toEqual([[6]])
    await expect.poll(() => steps.length).toBe(3)
    steps[2].finish()
    await batch
  })

  // ROOT CAUSE:
  //
  // The client gives up after 1.5 seconds, but the server computed the whole batch for nobody.
  //
  // We fixed this with the abort signal of the request. A step that runs ends, and no other step starts.
  it('starts no other step for a caller that left', async () => {
    const { steps, model } = manualModel()
    const queue = new EmbeddingQueue(model)
    const caller = new AbortController()
    const batch = queue.embed(texts(STEP_TEXTS * 3), 'query', caller.signal)
    const rejected = expect(batch).rejects.toThrow('left')

    await expect.poll(() => steps.length).toBe(1)
    caller.abort(new Error('left'))
    steps[0].finish()
    await rejected

    const next = queue.embed(['next'], 'query')
    await expect.poll(() => steps.length).toBe(2)
    expect(steps[1].texts).toEqual(['next'])
    steps[1].finish()
    await next
  })

  it('goes on after a step that failed', async () => {
    let calls = 0
    const queue = new EmbeddingQueue({ embed: async (texts) => {
      calls += 1
      if (calls === 1)
        throw new Error('model failed')
      return texts.map(() => [1])
    } })

    await expect(queue.embed(['a'], 'query')).rejects.toThrow('model failed')
    expect(await queue.embed(['b'], 'query')).toEqual([[1]])
  })
})
