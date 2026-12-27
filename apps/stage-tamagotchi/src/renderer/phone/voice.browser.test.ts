import type { PcmBlock } from '@proj-airi/pipelines-audio'

import { describe, expect, it, onTestFinished } from 'vitest'
import { userEvent } from 'vitest/browser'
import { effectScope } from 'vue'

import { createLineContext } from '../phone-host/socket'
import { PhoneSpeaker } from '../phone-host/speaker'
import { usePhoneVoice } from './voice'

const sampleRate = 24_000

/** A tone in blocks of 100 ms. */
function tone(seconds: number) {
  let frame = 0
  return new ReadableStream<PcmBlock>({
    pull(controller) {
      if (frame >= seconds * sampleRate) {
        controller.close()
        return
      }
      const channel = Float32Array.from({ length: sampleRate / 10 }, (_, index) => Math.sin((frame + index) / 10) / 4)
      controller.enqueue({ range: { sourceId: 'tone', startFrame: frame, endFrame: frame += channel.length }, sampleRate, channels: [channel] })
    },
  })
}

/** The speaker of the PC and the voice of the page, with a line between them. */
async function connectVoice() {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const voice = scope.run(usePhoneVoice)!
  const ends = { phone: (_text: string) => {} }
  const airi = createLineContext(text => setTimeout(() => ends.phone(text)))
  const phone = createLineContext(text => setTimeout(() => airi.receive(text)))
  ends.phone = phone.receive
  voice.connect(phone.context)
  await userEvent.click(document.body)
  await expect.poll(() => voice.unlocked.value).toBe(true)
  return { voice, speaker: new PhoneSpeaker(airi.context) }
}

describe('phone voice', () => {
  it('plays the voice that comes over the line, and tells the PC when it starts and ends', async () => {
    const { voice, speaker } = await connectVoice()
    const analyser = voice.context.createAnalyser()
    voice.connectSpeech(analyser)
    let started = false
    let loudest = 0
    const timer = setInterval(() => {
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      loudest = Math.max(loudest, ...samples)
    }, 20)
    onTestFinished(() => clearInterval(timer))

    const { throughMs } = await speaker.play({ id: 'clip', audio: tone(0.5), onStart: () => void (started = true) }).done

    expect(started).toBe(true)
    expect(throughMs).toBeGreaterThan(450)
    expect(throughMs).toBeLessThan(600)
    expect(loudest).toBeGreaterThan(0.2)
  })

  it('stops in the middle, and tells how much sounded', async () => {
    const { speaker } = await connectVoice()
    let start = () => {}
    const started = new Promise<void>(resolve => start = resolve)
    const playing = speaker.play({ id: 'clip', audio: tone(5), onStart: start })
    await started

    const { throughMs } = await playing.stop({ fadeMs: 50 })

    expect(throughMs).toBeLessThan(2_000)
  })
})
