import type { MaybeRefOrGetter } from 'vue'

import type { LineContext } from './line'

import { defineInvoke } from '@moeru/eventa'
import { encodeBase64 } from '@moeru/std/base64'
import { microphoneSource } from '@proj-airi/audio/browser'
import { Pcm16Encoder } from '@proj-airi/audio/encoding'
import { useEventListener } from '@vueuse/core'
import { nanoid } from 'nanoid'
import { onScopeDispose, reactive, ref, toValue } from 'vue'

import { PHONE_VOICE_RATE, phoneHeard, phoneListen, phoneVoiceBlock, phoneVoiceDropped, phoneVoiceSealed } from '../../shared/phone/live'

/** A frame holds a tenth of a second. The microphone gives far smaller blocks, and each frame has a cost on the air. */
const frameBytes = PHONE_VOICE_RATE * 2 / 10

/** The loudest sample of a frame, from 0 to 1. */
function peakOf(bytes: Uint8Array<ArrayBuffer>): number {
  return new Int16Array(bytes.buffer).reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0) / 32768
}

/**
 * Records the owner on this phone and gets the text from the PC, while the scope of the caller lives.
 *
 * The recording ends without a text when the page hides, because a phone can stop the microphone then.
 */
export function usePhoneMicrophone(line: MaybeRefOrGetter<LineContext | undefined>) {
  const microphone = microphoneSource(
    // She is silent while the owner speaks, so there is no echo to remove.
    { audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } },
    { contextOptions: { sampleRate: PHONE_VOICE_RATE } },
  )
  /** `writing`: the owner finished, and the PC writes the last text. */
  const state = ref<'idle' | 'listening' | 'writing'>('idle')
  /** What the speech recognition heard until now. Some providers give the text only at the end. */
  const heard = ref('')
  const level = ref(0)
  let current: { capture: AbortController, drop: () => void } | undefined

  /**
   * Records until `finish` or `cancel` runs. Call it in the handler of a tap, because the browser asks for the microphone.
   *
   * Returns the text of the owner. It is empty when no speech was heard, and `undefined` after `cancel`.
   */
  async function listen(): Promise<string | undefined> {
    const context = toValue(line)
    if (!context)
      throw new Error('The phone is not connected to AIRI.')
    cancel()

    const id = nanoid()
    const capture = new AbortController()
    const { promise: dropped, resolve } = Promise.withResolvers<undefined>()
    const recording = { capture, drop: () => {
      if (toValue(line) === context)
        void context.emit(phoneVoiceDropped, { id })
      resolve(undefined)
    } }
    current = recording
    heard.value = ''
    level.value = 0
    state.value = 'listening'
    const stopHeard = context.on(phoneHeard, ({ body }) => {
      if (body?.id === id)
        heard.value = body.text
    })
    try {
      return await Promise.race([dropped, send(context, id, microphone.open(capture.signal), capture)])
    }
    finally {
      stopHeard()
      capture.abort()
      if (current === recording) {
        current = undefined
        state.value = 'idle'
      }
    }
  }

  async function send(context: LineContext, id: string, audio: ReturnType<typeof microphone.open>, capture: AbortController): Promise<string> {
    let answer: Promise<{ text: string }> | undefined
    let frame = new Uint8Array(frameBytes)
    let filled = 0
    const sendFrame = () => {
      const samples = frame.slice(0, filled)
      level.value = peakOf(samples)
      void context.emit(phoneVoiceBlock, { id, data: encodeBase64(samples) })
      frame = new Uint8Array(frameBytes)
      filled = 0
    }

    const reader = new Pcm16Encoder(audio, { sampleRate: PHONE_VOICE_RATE }).stream.getReader()
    for (let { value, done } = await reader.read(); !done; { value, done } = await reader.read()) {
      if (!answer) {
        // Samples mean that the owner allowed the microphone. She stops to listen only then.
        answer = defineInvoke(context, phoneListen)({ id })
        // A PC that cannot listen refuses at once.
        void answer.catch(() => capture.abort())
      }
      for (let rest = value!; rest.length > 0;) {
        const part = rest.subarray(0, frameBytes - filled)
        frame.set(part, filled)
        filled += part.length
        rest = rest.subarray(part.length)
        if (filled === frameBytes)
          sendFrame()
      }
    }
    if (!answer)
      return ''
    if (filled > 0)
      sendFrame()
    void context.emit(phoneVoiceSealed, { id })
    return (await answer).text
  }

  /** The owner finished. `listen` returns the text. */
  function finish() {
    if (state.value !== 'listening')
      return
    state.value = 'writing'
    current?.capture.abort()
  }

  /** Drops what the owner said. */
  function cancel() {
    current?.drop()
  }

  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'hidden')
      cancel()
  })
  onScopeDispose(cancel)

  return reactive({ state, heard, level, listen, finish, cancel })
}

export type PhoneMicrophone = ReturnType<typeof usePhoneMicrophone>
