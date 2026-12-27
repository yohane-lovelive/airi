import type { EventContext } from '@moeru/eventa'

import type { PhoneConnection, PhoneDevice, PhoneStatus } from '../../../../shared/eventa/phone'

import messages from '@proj-airi/i18n/locales'

import { defineInvokeHandler } from '@moeru/eventa'
import { usePhoneStore } from '@proj-airi/stage-ui/stores/modules/phone'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import PhonePage from './phone.vue'

import { phoneGetStatus, phoneRemoveDevice, phoneSetEnabled, phoneStartPairing } from '../../../../shared/eventa/phone'

const bridge = vi.hoisted(() => ({ context: undefined as unknown }))

// One context stands for the IPC between the window and the main process.
vi.mock('@proj-airi/electron-vueuse', async (importOriginal) => {
  const { createContext, defineInvoke } = await import('@moeru/eventa')
  const context = createContext()
  bridge.context = context
  return {
    ...await importOriginal<typeof import('@proj-airi/electron-vueuse')>(),
    useElectronEventaInvoke: (event: Parameters<typeof defineInvoke>[1]) => defineInvoke(context, event),
  }
})

const phone: PhoneDevice = { id: 'phone-1', name: 'Android Pixel', registeredAt: Date.now(), seenAt: Date.now() }

/** Stands for the main process. `connections` are the answers to each try, in order. */
function mainProcess(...connections: PhoneConnection[]) {
  const context = bridge.context as EventContext<unknown, { raw?: unknown }>
  const state: PhoneStatus = { enabled: false, connection: { state: 'off' }, devices: [] }
  // IPC copies every value.
  const read = () => structuredClone(state)
  const stops = [
    defineInvokeHandler(context, phoneGetStatus, read),
    defineInvokeHandler(context, phoneSetEnabled, ({ enabled }) => {
      state.enabled = enabled
      state.connection = enabled ? connections.shift()! : { state: 'off' }
      return read()
    }),
    defineInvokeHandler(context, phoneStartPairing, () => ({ url: 'https://pc.example.ts.net:8443/#register=code', expiresAt: Date.now() + 300_000 })),
    defineInvokeHandler(context, phoneRemoveDevice, ({ id }) => {
      state.devices = state.devices.filter(device => device.id !== id)
      return read()
    }),
  ]
  onTestFinished(() => stops.forEach(stop => stop()))
  return state
}

async function openPage() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const screen = await render(PhonePage, { global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: messages as never })] } })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return screen
}

describe('phone page', () => {
  it('names the step that is left in Tailscale, and connects after a new try', async () => {
    mainProcess({ state: 'tailscale-no-https' }, { state: 'ready', address: 'https://pc.example.ts.net:8443' })
    const screen = await openPage()

    await screen.getByText('Use AIRI from a phone').click()
    await expect.element(screen.getByText('HTTPS is off in Tailscale')).toBeVisible()
    await expect.element(screen.getByRole('button', { name: 'Show the QR code' })).not.toBeInTheDocument()

    await screen.getByRole('button', { name: 'Check again' }).click()
    await expect.element(screen.getByText('https://pc.example.ts.net:8443')).toBeVisible()
    expect(usePhoneStore().enabled).toBe(true)
  })

  it('hides the code when a phone used it, and shows that phone', async () => {
    const state = mainProcess({ state: 'ready', address: 'https://pc.example.ts.net:8443' })
    const screen = await openPage()
    await screen.getByText('Use AIRI from a phone').click()
    await screen.getByRole('button', { name: 'Show the QR code' }).click()
    const code = screen.getByRole('img', { name: 'QR code that registers a phone' })
    await expect.element(code).toBeVisible()

    state.devices = [phone]

    await expect.element(screen.getByText('Android Pixel'), { timeout: 5_000 }).toBeVisible()
    await expect.element(code).not.toBeInTheDocument()
  })

  it('removes a phone only after a second press', async () => {
    const state = mainProcess()
    state.devices = [phone]
    const screen = await openPage()

    await screen.getByRole('button', { name: 'Remove' }).click()
    expect(state.devices).toHaveLength(1)
    await screen.getByRole('button', { name: 'Remove this phone' }).click()

    await expect.element(screen.getByText('No phone is registered yet.')).toBeVisible()
    expect(state.devices).toHaveLength(0)
  })
})
