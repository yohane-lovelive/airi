import type { ShortcutRegistrationResult } from '@proj-airi/stage-shared/global-shortcut'
import type { InferOutput } from 'valibot'

import type { RegisterMainShortcutParams } from '../../services/electron/global-shortcut'

import { ShortcutFailureReasons } from '@proj-airi/stage-shared/global-shortcut'
import { parse } from 'valibot'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { globalAppConfigSchema } from '../../configs/global'
import { setupSpotlightWindowManager } from './index'

type SpotlightParams = Parameters<typeof setupSpotlightWindowManager>[0]

const electron = vi.hoisted(() => {
  const notifications: Array<{ body: string, click: () => void }> = []

  class FakeNotification {
    private readonly listeners = new Map<string, () => void>()

    constructor(private readonly options: { body: string }) {}

    once(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }

    show() {
      notifications.push({ body: this.options.body, click: () => this.listeners.get('click')?.() })
    }
  }

  return { FakeNotification, notifications }
})

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: class {},
  ipcMain: {},
  Notification: electron.FakeNotification,
  screen: {},
}))

const ctrlShiftA = { modifiers: ['ctrl' as const, 'shift' as const], key: 'KeyA' }
const ctrlAltA = { modifiers: ['ctrl' as const, 'alt' as const], key: 'KeyA' }

/** One computer: the settings file stays between the starts, and other apps can hold keys. */
function computer() {
  let file = '{}'
  const keysOfOtherApps = new Set<string>()
  const openSettings = vi.fn(async () => {})

  function start() {
    const appConfig = {
      get: () => parse(globalAppConfigSchema, JSON.parse(file)),
      update: (value: InferOutput<typeof globalAppConfigSchema>) => {
        file = JSON.stringify(value)
      },
    }
    const globalShortcut = {
      registerMainShortcut: ({ binding }: RegisterMainShortcutParams): ShortcutRegistrationResult =>
        keysOfOtherApps.has([...binding.accelerator.modifiers, binding.accelerator.key].join('+'))
          ? { id: binding.id, ok: false, reason: ShortcutFailureReasons.Conflict }
          : { id: binding.id, ok: true },
    }
    return setupSpotlightWindowManager({
      appConfig,
      chatWindow: {},
      globalShortcut,
      i18n: { t: (key: string, values?: Record<string, string>) => `${key} ${values?.shortcut ?? ''}` },
      openSettings,
      serverChannel: {},
    } as unknown as SpotlightParams)
  }

  return { keysOfOtherApps, openSettings, start }
}

describe('setupSpotlightWindowManager', () => {
  beforeEach(() => {
    electron.notifications.length = 0
  })

  it('stays silent when the shortcut is free', () => {
    computer().start()

    expect(electron.notifications).toEqual([])
  })

  it('names the keys that another app holds, and opens their settings on a click', () => {
    const pc = computer()
    pc.keysOfOtherApps.add('ctrl+shift+KeyA')
    pc.start()

    expect(electron.notifications).toHaveLength(1)
    expect(electron.notifications[0].body).toContain('Ctrl + Shift + A')

    electron.notifications[0].click()
    expect(pc.openSettings).toHaveBeenCalledExactlyOnceWith('/settings/system/window-shortcuts')
  })

  // ROOT CAUSE:
  //
  // Another app held Ctrl+Shift+A all the time, so each start of AIRI failed to register it and showed the same notice.
  // The notice now shows one time for each chosen shortcut. The settings page shows the state after that.
  it('shows one notice for the same keys over several starts', () => {
    const pc = computer()
    pc.keysOfOtherApps.add('ctrl+shift+KeyA')
    pc.start()
    pc.start()
    pc.start()

    expect(electron.notifications).toHaveLength(1)
  })

  it('shows a new notice when keys that the user chose later stop working', () => {
    const pc = computer()
    pc.keysOfOtherApps.add('ctrl+shift+KeyA')
    expect(pc.start().updateShortcutAccelerator(ctrlAltA).ok).toBe(true)
    pc.start()
    expect(electron.notifications).toHaveLength(1)

    pc.keysOfOtherApps.add('ctrl+alt+KeyA')
    pc.start()
    pc.start()

    expect(electron.notifications).toHaveLength(2)
    expect(electron.notifications[1].body).toContain('Ctrl + Alt + A')
  })

  it('shows the notice again for keys that the user chose again', () => {
    const pc = computer()
    pc.keysOfOtherApps.add('ctrl+shift+KeyA')
    const manager = pc.start()
    pc.keysOfOtherApps.clear()
    expect(manager.updateShortcutAccelerator(ctrlShiftA).ok).toBe(true)

    pc.keysOfOtherApps.add('ctrl+shift+KeyA')
    pc.start()

    expect(electron.notifications).toHaveLength(2)
  })
})
