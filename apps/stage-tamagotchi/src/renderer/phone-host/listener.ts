import type { LineContext } from './socket'

import { decodeBase64 } from '@moeru/std/base64'
import { decodePcm16 } from '@proj-airi/audio/encoding'
import { useVoiceRephrase, VOICE_REPHRASE_TIMEOUT_MS } from '@proj-airi/stage-ui/composables/voice-rephrase'
import { readTranscript } from '@proj-airi/stage-ui/libs/audio/hearing-transcriber'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { secondsToMilliseconds } from 'date-fns'
import { onScopeDispose } from 'vue'

import * as v from 'valibot'

import { PHONE_VOICE_RATE, phoneHeard, phoneListen, phoneRecordingSchema, phoneVoiceBlock, phoneVoiceBlockSchema, phoneVoiceDropped, phoneVoiceSealed } from '../../shared/phone/live'
import { defineLineHandler } from './socket'

/** The time that the speech recognition has for its last text after the owner finished. */
const lastTextTimeoutMs = secondsToMilliseconds(30)

interface Recording {
  id: string
  samples: ReadableStreamDefaultController<Uint8Array>
  /** Ends the work on this recording. The reason is the error that the phone gets. */
  abort: AbortController
  lastText?: ReturnType<typeof setTimeout>
}

/**
 * Writes down what the owner says on the phone, with the speech recognition of this window.
 *
 * The phone sends the samples while the owner speaks, so a provider with live results shows them at once. One recording
 * runs at a time, and a newer one ends the one before it.
 *
 * Call it in the setup of a component. Returns the function that serves one line while the scope of its caller lives.
 */
export function usePhoneListener() {
  const hearing = useHearingStore()
  const { rephrase } = useVoiceRephrase()

  /** Cleans the text as the voice input of the PC does. A failure keeps the text of the speech recognition. */
  async function clean(text: string, ids: { inputId: string, sessionId: string }, signal: AbortSignal) {
    if (!text || !hearing.rephraseEnabled)
      return text
    try {
      const [cleaned] = await rephrase([text], AbortSignal.any([signal, AbortSignal.timeout(VOICE_REPHRASE_TIMEOUT_MS)]), ids)
      return cleaned?.trim() || text
    }
    catch (error) {
      signal.throwIfAborted()
      console.warn('[phone] The spoken text stays as the speech recognition wrote it:', error)
      return text
    }
  }

  return function serve(line: LineContext, options: {
    sessionId: () => string
    /** The owner starts to speak. */
    onStart: () => void
    /** The owner still speaks. It runs a few times each second. */
    onSpeaking: () => void
  }) {
    let current: Recording | undefined
    /** Returns the running recording when a frame of the phone belongs to it. */
    const recordingOf = (body: unknown) => {
      const { success, output } = v.safeParse(phoneRecordingSchema, body)
      return success && output.id === current?.id ? current : undefined
    }
    const drop = (recording: Recording | undefined, reason: string) => recording?.abort.abort(new Error(reason))

    defineLineHandler(line, phoneListen, async (input) => {
      const { id } = v.parse(phoneRecordingSchema, input)
      drop(current, 'A newer recording started.')
      if (!hearing.configured)
        throw new Error('The speech recognition is not set up on the PC.')

      let samples!: Recording['samples']
      const bytes = new ReadableStream<Uint8Array>({ start: controller => void (samples = controller) })
      const recording: Recording = { id, samples, abort: new AbortController() }
      const { signal } = recording.abort
      const sessionId = options.sessionId()
      current = recording
      options.onStart()
      try {
        const audio = decodePcm16(bytes, { sampleRate: PHONE_VOICE_RATE })
        const text = await readTranscript(hearing.createTranscriber().transcribe({ audio, signal }), text => void line.emit(phoneHeard, { id, text }))
        return { text: await clean(text ?? '', { inputId: id, sessionId }, signal) }
      }
      finally {
        clearTimeout(recording.lastText)
        if (current === recording)
          current = undefined
      }
    })
    line.on(phoneVoiceBlock, ({ body }) => {
      const { success, output } = v.safeParse(phoneVoiceBlockSchema, body)
      const recording = success ? recordingOf(output) : undefined
      if (!success || !recording || recording.lastText)
        return
      options.onSpeaking()
      recording.samples.enqueue(new Uint8Array(decodeBase64(output.data)))
    })
    line.on(phoneVoiceSealed, ({ body }) => {
      const recording = recordingOf(body)
      if (!recording || recording.lastText)
        return
      recording.lastText = setTimeout(drop, lastTextTimeoutMs, recording, 'The speech recognition did not finish.')
      recording.samples.close()
    })
    line.on(phoneVoiceDropped, ({ body }) => drop(recordingOf(body), 'The owner dropped the recording.'))
    onScopeDispose(() => drop(current, 'The phone left.'))
  }
}
