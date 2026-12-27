import type { PcmBlock, PlaybackClip, PlaybackDriver, PlayedAudio, PlayingAudio } from '@proj-airi/pipelines-audio'

import type { LineContext } from './socket'

import { encodeBase64 } from '@moeru/std/base64'
import { secondsToMilliseconds } from 'date-fns'
import { nanoid } from 'nanoid'
import { safeParse } from 'valibot'

import { phoneClipBlock, phoneClipEnded, phoneClipEndSchema, phoneClipOpened, phoneClipSealed, phoneClipStarted, phoneClipStateSchema, phoneClipStop } from '../../shared/phone/live'

/** The time that the phone has to confirm a stop, after the fade. */
const stopTimeoutMs = secondsToMilliseconds(1)

interface SentClip {
  started: () => void
  ended: (throughMs?: number) => void
}

/** Mixes the channels to one and packs the samples, because a phone gets a voice over the air. */
export function packBlock({ channels }: Pick<PcmBlock, 'channels'>): string {
  const samples = new Int16Array(channels[0]!.length)
  for (let index = 0; index < samples.length; index++) {
    const mixed = channels.reduce((sum, channel) => sum + channel[index]!, 0) / channels.length
    samples[index] = Math.round(Math.max(-1, Math.min(1, mixed)) * 32767)
  }
  return encodeBase64(new Uint8Array(samples.buffer))
}

/**
 * Plays the clips of a reply on the phone.
 *
 * The clock is the clock of this window. The phone reports the start and the end of each clip, so the emotions of a
 * reply keep their place in the voice. A phone that goes out of reach ends its clips, because a reply waits for them.
 */
export class PhoneSpeaker implements PlaybackDriver {
  private readonly clips = new Map<string, SentClip>()
  private closed = false

  constructor(private readonly line: LineContext) {
    line.on(phoneClipStarted, ({ body }) => {
      const { success, output } = safeParse(phoneClipStateSchema, body)
      if (success)
        this.clips.get(output.id)?.started()
    })
    line.on(phoneClipEnded, ({ body }) => {
      const { success, output } = safeParse(phoneClipEndSchema, body)
      if (!success)
        return
      if (output.error)
        console.warn('[phone] A clip did not play to its end:', output.error)
      this.clips.get(output.id)?.ended(output.throughMs)
    })
  }

  nowMs(): number {
    return performance.now()
  }

  play(clip: PlaybackClip): PlayingAudio {
    const id = nanoid()
    const { promise, resolve } = Promise.withResolvers<PlayedAudio>()
    const reader = clip.audio instanceof ReadableStream ? clip.audio.getReader() : undefined
    let startMs: number | undefined

    this.clips.set(id, {
      started: () => {
        if (startMs !== undefined)
          return
        startMs = this.nowMs()
        clip.onStart?.()
      },
      ended: (throughMs = startMs === undefined ? 0 : this.nowMs() - startMs) => {
        if (!this.clips.delete(id))
          return
        void reader?.cancel('The clip ended on the phone').catch(() => {})
        resolve({ throughMs, ...(startMs !== undefined && throughMs > 0 ? { interval: { startMs, endMs: startMs + throughMs } } : {}) })
      },
    })
    if (this.closed)
      this.clips.get(id)?.ended()
    else
      void this.send(id, clip, reader).catch(error => this.fail(id, error))

    return {
      done: promise,
      stop: ({ fadeMs }) => {
        void this.line.emit(phoneClipStop, { id, fadeMs })
        setTimeout(() => this.clips.get(id)?.ended(), fadeMs + stopTimeoutMs)
        return promise
      },
    }
  }

  /** Ends the clips that the phone holds. The phone is out of reach, and no report comes from it. */
  endAll(): void {
    for (const clip of [...this.clips.values()])
      clip.ended()
  }

  close(): void {
    this.closed = true
    this.endAll()
  }

  private fail(id: string, error: unknown) {
    console.warn('[phone] A clip did not reach the phone:', error)
    void this.line.emit(phoneClipStop, { id, fadeMs: 0 })
    this.clips.get(id)?.ended()
  }

  private async send(id: string, clip: PlaybackClip, reader: ReadableStreamDefaultReader<PcmBlock> | undefined) {
    const delayMs = clip.startAtMs === undefined ? 0 : Math.max(0, clip.startAtMs - this.nowMs())
    if (clip.audio instanceof Blob) {
      const data = encodeBase64(new Uint8Array(await clip.audio.arrayBuffer()))
      void this.line.emit(phoneClipOpened, { id, delayMs, audio: { kind: 'file', type: clip.audio.type, data } })
      return
    }
    void this.line.emit(phoneClipOpened, { id, delayMs, audio: { kind: 'blocks' } })
    while (this.clips.has(id)) {
      const block = await reader!.read()
      // A clip that ended early cancels its stream, and the phone does not hold it then.
      if (!this.clips.has(id))
        return
      if (block.done) {
        void this.line.emit(phoneClipSealed, { id })
        return
      }
      void this.line.emit(phoneClipBlock, { id, sampleRate: block.value.sampleRate, data: packBlock(block.value) })
    }
  }
}
