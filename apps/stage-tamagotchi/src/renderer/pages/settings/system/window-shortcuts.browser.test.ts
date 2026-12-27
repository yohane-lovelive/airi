import type { EventContext } from '@moeru/eventa'
import type { ShortcutAccelerator, ShortcutBinding, ShortcutRegistrationResult } from '@proj-airi/stage-shared/global-shortcut'

import messages from '@proj-airi/i18n/locales'

import { defineInvokeHandler } from '@moeru/eventa'
import { ShortcutFailureReasons } from '@proj-airi/stage-shared/global-shortcut'
import { createPinia, disposePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { userEvent } from 'vitest/browser'
import { createI18n } from 'vue-i18n'

import WindowShortcutsPage from './window-shortcuts.vue'

import { electronShortcutList, electronSpotlightShortcutGet, electronSpotlightShortcutSet } from '../../../../shared/eventa'

const bridge = vi.hoisted(() => ({ context: undefined as unknown }))

// One context stands for the IPC between the window and the main process.
vi.mock('@proj-airi/electron-vueuse', async (importOriginal) => {
  const { createContext, defineInvoke } = await import('@moeru/eventa')
  const context = createContext()
  bridge.context = context
  return {
    ...await importOriginal<typeof import('@proj-airi/electron-vueuse')>(),
    getElectronEventaContext: () => context,
    useElectronEventaInvoke: (event: Parameters<typeof defineInvoke>[1]) => defineInvoke(context, event),
  }
})

const ctrlShiftA: ShortcutAccelerator = { modifiers: ['ctrl', 'shift'], key: 'KeyA' }

/** The main process with Ctrl+Shift+A as the chosen Spotlight shortcut. `held` keys belong to another app. */
function mainProcess(held: string[]) {
  const context = bridge.context as EventContext<unknown, { raw?: unknown }>
  let chosen = ctrlShiftA
  const isFree = (accelerator: ShortcutAccelerator) => !held.includes([...accelerator.modifiers, accelerator.key].join('+'))
  let registered = isFree(chosen)
  const stops = [
    defineInvokeHandler(context, electronSpotlightShortcutGet, () => chosen),
    defineInvokeHandler(context, electronShortcutList, (): ShortcutBinding[] => registered ? [{ id: 'spotlight', accelerator: chosen, scope: 'global' }] : []),
    defineInvokeHandler(context, electronSpotlightShortcutSet, ({ accelerator }): ShortcutRegistrationResult => {
      const next = accelerator ?? ctrlShiftA
      if (!isFree(next))
        return { id: 'spotlight', ok: false, reason: ShortcutFailureReasons.Conflict }
      chosen = next
      registered = true
      return { id: 'spotlight', ok: true, actualAccelerator: next }
    }),
  ]
  onTestFinished(() => stops.forEach(stop => stop()))
}

async function openPage() {
  const pinia = createPinia()
  const screen = await render(WindowShortcutsPage, { global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: messages as never })] } })
  onTestFinished(() => {
    screen.unmount()
    disposePinia(pinia)
  })
  return screen
}

describe('window shortcuts page', () => {
  it('shows no warning when the Spotlight shortcut works', async () => {
    mainProcess([])
    const screen = await openPage()

    await expect.element(screen.getByRole('button', { name: 'Ctrl + Shift + A' })).toBeVisible()
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument()
  })

  it('tells that another app holds the Spotlight keys, until the user chooses free keys', async () => {
    mainProcess(['ctrl+shift+KeyA'])
    const screen = await openPage()

    await expect.element(screen.getByRole('alert')).toHaveTextContent('another app')

    await screen.getByRole('button', { name: 'Ctrl + Shift + A' }).click()
    await userEvent.keyboard('{Control>}{Alt>}{KeyA}{/Alt}{/Control}')

    await expect.element(screen.getByRole('button', { name: 'Ctrl + Alt + A' })).toBeVisible()
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the warning when the new keys belong to another app too', async () => {
    mainProcess(['ctrl+shift+KeyA', 'ctrl+alt+KeyA'])
    const screen = await openPage()
    await expect.element(screen.getByRole('alert')).toBeVisible()

    await screen.getByRole('button', { name: 'Ctrl + Shift + A' }).click()
    await userEvent.keyboard('{Control>}{Alt>}{KeyA}{/Alt}{/Control}')

    await expect.element(screen.getByRole('button', { name: 'Ctrl + Shift + A' })).toBeVisible()
    await expect.element(screen.getByRole('alert')).toBeVisible()
  })
})
