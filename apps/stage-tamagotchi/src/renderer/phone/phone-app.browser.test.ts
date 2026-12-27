import type { PhoneCharacterSource } from '../../shared/eventa/phone'

import messages from '@proj-airi/i18n/locales/en'

import { useMMD } from '@proj-airi/stage-ui-mmd/stores/mmd'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import PhoneApp from './phone-app.vue'

// The scene needs a real model. Here it only shows what it gets.
vi.mock('@proj-airi/stage-ui-mmd/components/scenes', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    MMD: defineComponent({
      props: ['modelSrc', 'textureBudget'],
      setup: props => () => h('div', { 'data-testid': 'scene' }, `${props.modelSrc} ${props.textureBudget}`),
    }),
  }
})

const character: PhoneCharacterSource = {
  language: 'ja',
  model: { id: 'model/1', name: 'ENE', format: 'pmx-zip' },
  look: { albedoGlow: 0.2, physicsEnabled: false },
}

/** Stands for AIRI on the PC. A valid code registers this phone. */
function serve(options: { registered: boolean, validCode?: string, character?: PhoneCharacterSource }) {
  let { registered } = options
  const requests: string[] = []
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input)
    requests.push(path)
    if (path === '/api/devices') {
      const { code } = JSON.parse(String(init?.body))
      registered ||= code === options.validCode
      return new Response('{}', { status: code === options.validCode ? 200 : 403 })
    }
    return registered ? Response.json(options.character ?? character) : new Response('{}', { status: 401 })
  })
  onTestFinished(() => void vi.restoreAllMocks())
  return requests
}

async function openPage(hash = '') {
  history.replaceState(null, '', `${location.pathname}${location.search}${hash}`)
  const pinia = createPinia()
  setActivePinia(pinia)
  const screen = await render(PhoneApp, {
    global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en: messages } as never })] },
  })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return screen
}

describe('phone app', () => {
  beforeEach(() => history.replaceState(null, '', location.pathname + location.search))

  it('registers with the code of the address, removes the code, and shows her as on the PC', async () => {
    serve({ registered: false, validCode: 'good' })
    const screen = await openPage('#register=good')

    await expect.element(screen.getByTestId('scene')).toHaveTextContent('/api/character/models/model%2F1 201326592')
    expect(location.hash).toBe('')
    expect(useMMD()).toMatchObject({ albedoGlow: 0.2, physicsEnabled: false, gazeMode: 'camera' })
  })

  it('tells an unknown phone how to register, and an old code that it is old', async () => {
    serve({ registered: false, validCode: 'good' })

    await expect.element((await openPage()).getByText('This phone is not registered')).toBeVisible()
    await expect.element((await openPage('#register=old')).getByText('This QR code no longer works')).toBeVisible()
  })

  it('opens for a registered phone that scans an old code again', async () => {
    serve({ registered: true, validCode: 'good' })
    const screen = await openPage('#register=old')

    await expect.element(screen.getByTestId('scene')).toBeInTheDocument()
  })

  it('says that a phone cannot show a model of another kind', async () => {
    serve({ registered: true, character: { language: 'ja', model: { id: 'live2d', name: 'Hiyori', format: 'live2d-zip' } } })
    const screen = await openPage()

    await expect.element(screen.getByText('A phone cannot show this model')).toBeVisible()
  })
})
