import { bigramSimilarity } from '@proj-airi/core-agent'
import { describe, expect, it, vi } from 'vitest'

import { EMBED_STEP_TEXTS } from '../memory-recall'
import { TopicVectors } from './topic-vectors'

/** A unit vector whose cosine with `unit(0)` is `cos`. */
function unit(cos: number) {
  return [cos, Math.sqrt(1 - cos ** 2)]
}

describe('topicVectors', () => {
  it('embeds each text once, and compares two texts with vectors on the scale of character pairs', async () => {
    const embed = vi.fn(async (texts: string[]) => texts.map(text => text === 'ラーメン' ? unit(1) : unit(0.8)))
    const vectors = new TopicVectors({ embed })

    await vectors.prepare(['ラーメン', '麺類', 'ラーメン'])
    await vectors.prepare(['ラーメン', '麺類'])

    expect(embed).toHaveBeenCalledTimes(1)
    expect(embed.mock.calls[0][0]).toEqual(['ラーメン', '麺類'])
    // A cosine of 0.8 is the middle of the range from 0.7 to 0.9.
    expect(vectors.similarity('ラーメン', '麺類')).toBeCloseTo(0.5)
    expect(vectors.lastMode).toBe('vectors')
  })

  it('compares by character pairs when the server fails, and asks again in a later turn', async () => {
    const embed = vi.fn<(texts: string[]) => Promise<number[][]>>()
      .mockRejectedValueOnce(new Error('503'))
      .mockImplementation(async texts => texts.map(() => unit(1)))
    const vectors = new TopicVectors({ embed })

    await vectors.prepare(['ラーメン屋', 'ラーメン'])
    expect(vectors.similarity('ラーメン屋', 'ラーメン')).toBe(bigramSimilarity('ラーメン屋', 'ラーメン'))
    expect(vectors.lastMode).toBe('characters')

    await vectors.prepare(['ラーメン屋', 'ラーメン'])
    expect(vectors.similarity('ラーメン屋', 'ラーメン')).toBe(1)
    expect(vectors.lastMode).toBe('vectors')
  })

  // ROOT CAUSE:
  //
  // A turn dropped its request of up to 32 texts after 1.5 seconds. A slow server needs longer, so no vector arrived,
  // and each turn sent the same texts again.
  //
  // We fixed this with small requests that go on after the turn.
  it('uses the vectors of a slow request at the next turn, and does not send its texts again', async () => {
    const slow = Promise.withResolvers<void>()
    const embed = vi.fn(async (texts: string[]) => {
      await slow.promise
      return texts.map(() => unit(1))
    })
    const vectors = new TopicVectors({ embed, waitMs: 5 })

    await vectors.prepare(['ラーメン屋', 'ラーメン'])
    expect(vectors.lastMode).toBe('characters')
    slow.resolve()
    await vectors.prepare(['ラーメン屋', 'ラーメン'])

    expect(vectors.lastMode).toBe('vectors')
    expect(embed).toHaveBeenCalledTimes(1)
  })

  it('sends small requests, and keeps the vectors that came before a failure', async () => {
    const embed = vi.fn<(texts: string[]) => Promise<number[][]>>()
      .mockImplementationOnce(async texts => texts.map(() => unit(1)))
      .mockRejectedValueOnce(new Error('503'))
      .mockImplementation(async texts => texts.map(() => unit(1)))
    const vectors = new TopicVectors({ embed })
    const topics = Array.from({ length: EMBED_STEP_TEXTS + 1 }, (_, index) => `topic ${index}`)

    await vectors.prepare(topics)
    expect(embed.mock.calls.map(([texts]) => texts.length)).toEqual([EMBED_STEP_TEXTS, 1])

    await vectors.prepare(topics)
    expect(embed.mock.calls[2][0]).toEqual([topics.at(-1)])
    expect(vectors.lastMode).toBe('vectors')
  })

  it('starts no request while the device is busy, for example while the character speaks', async () => {
    let busy = false
    const embed = vi.fn(async (texts: string[]) => {
      busy = true
      return texts.map(() => unit(1))
    })
    const vectors = new TopicVectors({ embed, busy: () => busy })
    const topics = Array.from({ length: EMBED_STEP_TEXTS + 1 }, (_, index) => `topic ${index}`)

    await vectors.prepare(topics)
    await vectors.prepare(topics)
    expect(embed).toHaveBeenCalledTimes(1)

    busy = false
    await vectors.prepare(topics)
    expect(embed).toHaveBeenCalledTimes(2)
  })

  it('keeps the recently used texts and drops the oldest ones over the capacity', async () => {
    const embed = vi.fn(async (texts: string[]) => texts.map(() => unit(1)))
    const vectors = new TopicVectors({ embed, capacity: 2 })

    await vectors.prepare(['a', 'b'])
    await vectors.prepare(['a'])
    await vectors.prepare(['c'])
    await vectors.prepare(['a', 'b'])

    // `b` was the oldest when `c` came, so only `b` is embedded again.
    expect(embed.mock.calls.map(call => call[0])).toEqual([['a', 'b'], ['c'], ['b']])
  })
})
