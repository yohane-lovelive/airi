import type { PcmBlock, PlaybackClip } from '@proj-airi/pipelines-audio'

import { decodeBase64 } from '@moeru/std/base64'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { phoneClipBlock, phoneClipEnded, phoneClipOpened, phoneClipSealed, phoneClipStarted, phoneClipStop } from '../../shared/phone/live'
import { createLineContext } from './socket'
import { packBlock, PhoneSpeaker } from './speaker'

/** Two ends of one line. Each text arrives in a later task, as over the air. */
function createLine() {
  const ends = { phone: (_text: string) => {} }
  const airi = createLineContext(text => queueMicrotask(() => ends.phone(text)))
  const phone = createLineContext(text => queueMicrotask(() => airi.receive(text)))
  ends.phone = phone.receive
  return { airi: airi.context, phone: phone.context }
}

function block(startFrame: number, ...channels: number[][]): PcmBlock {
  return { range: { sourceId: 'voice', startFrame, endFrame: startFrame + channels[0]!.length }, sampleRate: 24_000, channels: channels.map(channel => Float32Array.from(channel)) }
}

describe('phone speaker', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function setUp() {
    const { airi, phone } = createLine()
    const events: string[] = []
    let openedId = ''
    phone.on(phoneClipOpened, ({ body }) => {
      openedId = body!.id
      events.push(`opened ${body!.audio.kind}`)
    })
    phone.on(phoneClipBlock, ({ body }) => void events.push(`block ${body!.sampleRate} ${[...new Int16Array(new Uint8Array(decodeBase64(body!.data)).buffer)]}`))
    phone.on(phoneClipSealed, () => void events.push('sealed'))
    phone.on(phoneClipStop, ({ body }) => void events.push(`stop ${body!.fadeMs}`))
    return { speaker: new PhoneSpeaker(airi), phone, events, openedId: () => openedId }
  }

  it('sends the blocks in their order, and reports the start and the end that the phone tells', async () => {
    const { speaker, phone, events, openedId } = setUp()
    const onStart = vi.fn()
    const audio = new ReadableStream<PcmBlock>({
      start(controller) {
        controller.enqueue(block(0, [0, 1], [0, 0]))
        controller.enqueue(block(2, [-1]))
        controller.close()
      },
    })
    const playing = speaker.play({ id: 'clip', audio, onStart })
    await vi.advanceTimersByTimeAsync(10)

    expect(events).toEqual(['opened blocks', 'block 24000 0,16384', 'block 24000 -32767', 'sealed'])
    expect(onStart).not.toHaveBeenCalled()

    void phone.emit(phoneClipStarted, { id: openedId() })
    await vi.advanceTimersByTimeAsync(0)
    expect(onStart).toHaveBeenCalledOnce()

    void phone.emit(phoneClipEnded, { id: openedId(), throughMs: 120 })
    const { throughMs, interval } = await playing.done
    expect(throughMs).toBe(120)
    expect(interval!.endMs - interval!.startMs).toBe(120)
  })

  it('ends a stopped clip even when the phone does not answer', async () => {
    const { speaker, events } = setUp()
    const playing = speaker.play({ id: 'clip', audio: new Blob(['voice'], { type: 'audio/mpeg' }) } satisfies PlaybackClip)
    await vi.advanceTimersByTimeAsync(10)

    const stopped = playing.stop({ fadeMs: 80 })
    await vi.advanceTimersByTimeAsync(1_100)

    expect(events).toEqual(['opened file', 'stop 80'])
    await expect(stopped).resolves.toEqual({ throughMs: 0 })
  })

  // A reply waits for its clips. A clip that never ended kept the turn open, and she stayed silent after it.
  it('ends each clip when the line closes, and plays nothing after it', async () => {
    const { speaker, events } = setUp()
    const cancelled = vi.fn()
    const playing = speaker.play({ id: 'clip', audio: new ReadableStream<PcmBlock>({ cancel: cancelled }) })
    await vi.advanceTimersByTimeAsync(0)

    speaker.close()

    await expect(playing.done).resolves.toEqual({ throughMs: 0 })
    expect(cancelled).toHaveBeenCalledOnce()
    await expect(speaker.play({ id: 'later', audio: new Blob(['voice']) }).done).resolves.toEqual({ throughMs: 0 })
    expect(events).toEqual(['opened blocks'])
  })

  it('keeps a loud sample inside the range of the format', () => {
    const packed = new Int16Array(new Uint8Array(decodeBase64(packBlock(block(0, [2, -2])))).buffer)
    expect([...packed]).toEqual([32767, -32767])
  })
})
