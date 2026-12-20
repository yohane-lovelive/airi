import type { VoiceActivityOptions } from '../libs/voice/voice-activity-plugin'

import { createPinia, disposePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useAutomaticResponseStore } from './automatic-response'
import { useVoiceStore } from './voice'

const { listening } = vi.hoisted(() => ({ listening: { options: undefined as VoiceActivityOptions | undefined } }))

// The plugin reads `enabled` before each window of the microphone. No window then reaches a transcriber or the chat.
// A real window needs the VAD model and a microphone.
vi.mock('../libs/voice/voice-activity-plugin', () => ({
  createVoiceActivityPlugin: (options: VoiceActivityOptions) => {
    listening.options = options
    return { name: 'voice-activity', setup: () => undefined }
  },
}))

const cleanups: (() => void)[] = []

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  localStorage.clear()
})

it('ignores heard speech while automatic responses are off, except in a call that the owner starts', async () => {
  const pinia = createPinia()
  let voice!: ReturnType<typeof useVoiceStore>
  const app = createApp({ setup() {
    voice = useVoiceStore()
    return () => null
  } }).use(pinia).use(createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false, fallbackWarn: false }))
  app.mount(document.createElement('div'))
  cleanups.push(() => {
    app.unmount()
    disposePinia(pinia)
  })
  const automaticResponse = useAutomaticResponseStore(pinia)
  voice.startListening()
  voice.startCall()
  expect(listening.options?.enabled?.()).toBe(true)

  automaticResponse.enabled = false
  await nextTick()

  expect(voice.callActive).toBe(false)
  expect(listening.options?.enabled?.()).toBe(false)

  voice.startCall()
  expect(listening.options?.enabled?.()).toBe(true)
})
