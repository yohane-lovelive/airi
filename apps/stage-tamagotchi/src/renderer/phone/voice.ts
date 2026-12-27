import type { PcmBlock, PlayingAudio } from '@proj-airi/pipelines-audio'

import type { LineContext } from './line'

import { errorMessageFrom } from '@moeru/std'
import { decodeBase64 } from '@moeru/std/base64'
import { BrowserPlayback } from '@proj-airi/audio/browser'
import { wlipsyncProcessorUrl } from '@proj-airi/model-driver-lipsync/runtime/wlipsync/processor'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, ref } from 'vue'

import { phoneClipBlock, phoneClipEnded, phoneClipOpened, phoneClipSealed, phoneClipStarted, phoneClipStop } from '../../shared/phone/live'

/** The blocks of a voice come over the air at an uneven pace. This much sound waits before the first one plays. */
const streamLeadMs = 150
/** Her voice fades when the line is lost, so it does not break off. */
const lostFadeMs = 200

interface OpenClip {
  audio?: PlayingAudio
  blocks?: ReadableStreamDefaultController<PcmBlock>
  frames: number
}

/**
 * Makes an audio context that loads its worklets from the server only.
 *
 * NOTICE:
 * The lip sync loads its worklet from a `data:` address, and the content security policy of this page refuses it.
 * wLipSync has the address in its code, and `data:` in the policy lets injected markup run a script.
 * Source: `createWLipSyncNode` in `wlipsync/dist/wlipsync-single.js`, and `securityHeaders` in `main/services/airi/phone/server.ts`.
 * Remove this when wLipSync takes the address of its worklet from the caller.
 */
function createAudioContext(): AudioContext {
  const context = new AudioContext()
  const { audioWorklet } = context
  const addModule = audioWorklet.addModule.bind(audioWorklet)
  audioWorklet.addModule = (url, options) => addModule(String(url).startsWith('data:') ? wlipsyncProcessorUrl : url, options)
  return context
}

/** Turns the packed samples of a block into the form that the player takes. */
export function unpackBlock(id: string, startFrame: number, block: { sampleRate: number, data: string }): PcmBlock {
  const bytes = decodeBase64(block.data)
  const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
  const channel = Float32Array.from(samples, sample => sample / 32767)
  return { range: { sourceId: id, startFrame, endFrame: startFrame + channel.length }, sampleRate: block.sampleRate, channels: [channel] }
}

/**
 * Plays her voice on this phone, while the scope of the caller lives.
 *
 * A browser keeps the sound off until the owner taps the page once. Any tap turns it on.
 */
export function usePhoneVoice() {
  const context = createAudioContext()
  const player = new BrowserPlayback(context)
  const state = ref(context.state)
  const clips = new Map<string, OpenClip>()

  useEventListener(context, 'statechange', () => {
    state.value = context.state
  })
  async function unlock() {
    if (context.state !== 'running')
      await context.resume().catch(error => console.warn('[phone] The sound stays off:', error))
  }
  useEventListener(window, ['pointerup', 'keydown'], () => void unlock(), { passive: true })
  // A phone call stops the sound of the page. After it, the page can start it again without a tap.
  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'visible')
      void unlock()
  })

  function connect(line: LineContext) {
    line.on(phoneClipOpened, ({ body }) => {
      if (!body)
        return
      const { id, delayMs, audio } = body
      const clip: OpenClip = { frames: 0 }
      clips.set(id, clip)
      const source = audio.kind === 'file'
        ? new Blob([new Uint8Array(decodeBase64(audio.data))], { type: audio.type })
        : new ReadableStream<PcmBlock>({ start: controller => void (clip.blocks = controller) })
      clip.audio = player.play({
        id,
        audio: source,
        startAtMs: player.nowMs() + Math.max(delayMs, audio.kind === 'blocks' ? streamLeadMs : 0),
        onStart: () => void line.emit(phoneClipStarted, { id }),
      })
      void clip.audio.done
        .then(({ throughMs }) => ({ id, throughMs }), error => ({ id, throughMs: 0, error: (errorMessageFrom(error) ?? 'unknown').slice(0, 500) }))
        .then((end) => {
          clips.delete(id)
          return line.emit(phoneClipEnded, end)
        })
        .catch(error => console.warn('[phone] The end of a clip did not reach AIRI:', error))
    })
    line.on(phoneClipBlock, ({ body }) => {
      const clip = body && clips.get(body.id)
      if (!body || !clip?.blocks)
        return
      const block = unpackBlock(body.id, clip.frames, body)
      clip.frames = block.range.endFrame
      clip.blocks.enqueue(block)
    })
    line.on(phoneClipSealed, ({ body }) => {
      const clip = body && clips.get(body.id)
      clip?.blocks?.close()
      if (clip)
        clip.blocks = undefined
    })
    line.on(phoneClipStop, ({ body }) => {
      if (body)
        stop(body.id, body.fadeMs)
    })
  }

  function stop(id: string, fadeMs: number) {
    const clip = clips.get(id)
    if (!clip)
      return
    // The stop cancels the stream, and a block that is on its way must not enter it then.
    clip.blocks = undefined
    void clip.audio?.stop({ fadeMs }).catch(() => {})
  }

  function stopAll() {
    for (const id of [...clips.keys()])
      stop(id, lostFadeMs)
  }
  onScopeDispose(() => {
    stopAll()
    void context.close()
  })

  return {
    context,
    /** The browser lets the page play sound. */
    unlocked: computed(() => state.value === 'running'),
    unlock,
    connect,
    stopAll,
    /** Connects the lip sync of the model to her voice. */
    connectSpeech: (node: AudioNode) => player.connect(node),
  }
}
