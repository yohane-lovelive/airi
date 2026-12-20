import en from '@proj-airi/i18n/locales/en'

import { getDeviceSettingValue } from '@proj-airi/stage-shared/storage'
import { useAutomaticResponseStore } from '@proj-airi/stage-ui/stores/automatic-response'
import { usePerceptionStore } from '@proj-airi/stage-ui/stores/perception'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from 'vitest-browser-vue'
import { page } from 'vitest/browser'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import ControlsIsland from './index.vue'

import { controlsIslandPlacementKey } from './use-controls-island-placement'

import '@unocss/reset/tailwind.css'
import 'virtual:uno.css'

vi.mock('@proj-airi/electron-vueuse', () => ({
  useElectronEventaContext: () => ref({ on: vi.fn(() => vi.fn()), emit: vi.fn() }),
  useElectronEventaInvoke: () => vi.fn().mockResolvedValue(false),
  useElectronMouseInElement: () => ({ isOutside: ref(false) }),
}))

vi.mock('@moeru/eventa', async importOriginal => ({
  ...await importOriginal<typeof import('@moeru/eventa')>(),
  defineInvoke: () => vi.fn(),
}))

// The card store reads the account refs to synchronize cards. Without an account the user is `local`.
vi.mock('@proj-airi/stage-ui/stores/auth', async () => {
  const { ref } = await import('vue')
  const auth = {
    credits: ref(0),
    isAuthenticated: ref(false),
    needsLogin: ref(false),
    user: ref(null),
    userId: ref('local'),
    onAuthenticated: () => () => {},
    onLogout: () => () => {},
  }
  return { useAuthStore: () => auth }
})

function mountControlsIsland() {
  const pinia = createPinia()
  const screen = render(ControlsIsland, {
    global: {
      provide: {
        [controlsIslandPlacementKey as symbol]: {
          dock: ref('bottom-right' as const),
          isTop: computed(() => false),
          isLeft: computed(() => false),
          motionPhase: ref('idle'),
        },
      },
      plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en } })],
      directives: { 'track-button': {} },
      stubs: { transition: true },
    },
  })
  return { screen, automaticResponse: useAutomaticResponseStore(pinia), perception: usePerceptionStore(pinia) }
}

beforeEach(async () => {
  await page.viewport(1100, 850)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.style.lineHeight = ''
})

describe('controls Island switches of the model cost', () => {
  it('turns automatic responses off and on, and the device keeps the choice', async () => {
    const { screen, automaticResponse } = mountControlsIsland()
    const response = screen.getByTestId('controls-island-response')
    await expect.element(response).toHaveAttribute('aria-pressed', 'true')

    await response.click()

    await expect.element(response).toHaveAttribute('aria-pressed', 'false')
    await expect.element(response).toHaveAccessibleName('Turn on automatic responses. The character talks on its own and replies to your voice.')
    expect(automaticResponse.enabled).toBe(false)
    expect(getDeviceSettingValue('automatic-response.enabled')).toBe(false)

    await response.click()

    await expect.element(response).toHaveAttribute('aria-pressed', 'true')
    expect(automaticResponse.enabled).toBe(true)
  })

  it('shows the eye before the owner turned perception on, and one press turns it on', async () => {
    const { screen, perception } = mountControlsIsland()
    perception.supported = true
    perception.paused = true
    const eye = screen.getByTestId('controls-island-perception')
    await expect.element(eye).toHaveAccessibleName('Turn on screen perception. When the character speaks, images of the screen go to the chat model.')

    await eye.click()

    expect(perception.enabled).toBe(true)
    expect(perception.paused).toBe(false)

    await eye.click()

    expect(perception.enabled).toBe(true)
    expect(perception.paused).toBe(true)
  })

  it('hides the eye in an app that cannot see the screen', async () => {
    const { screen } = mountControlsIsland()

    await expect.element(screen.getByTestId('controls-island-response')).toBeVisible()
    expect(screen.getByTestId('controls-island-perception').query()).toBeNull()
  })
})
