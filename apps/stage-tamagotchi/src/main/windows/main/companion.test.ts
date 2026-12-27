import type { BrowserWindow } from 'electron'

import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { Companion } from './companion'

/** A window that emits `show` and `hide` at each call, as Electron does. */
function createWindow() {
  const window = Object.assign(new EventEmitter(), {
    show: vi.fn(() => window.emit('show')),
    showInactive: vi.fn(() => window.emit('show')),
    hide: vi.fn(() => window.emit('hide')),
  })
  return window
}

describe('companion', () => {
  it('counts as shown from the start, before the window has its first frame', () => {
    const companion = new Companion(createWindow() as unknown as BrowserWindow, { shown: true })

    expect(companion.shown).toBe(true)
  })

  it('goes away and comes back, and tells each change once', () => {
    const window = createWindow()
    const companion = new Companion(window as unknown as BrowserWindow, { shown: true })
    const changes: boolean[] = []
    companion.onChange(shown => changes.push(shown))

    companion.putAway()
    expect(companion.shown).toBe(false)

    companion.show()
    // A click on the tray icon shows a window that already shows.
    window.show()
    expect(companion.shown).toBe(true)
    expect(changes).toEqual([false, true])
  })

  it('follows a window that another part of the app hides', () => {
    const window = createWindow()
    const companion = new Companion(window as unknown as BrowserWindow, { shown: true })

    window.hide()

    expect(companion.shown).toBe(false)
  })

  it('tells nothing to a removed listener', () => {
    const window = createWindow()
    const companion = new Companion(window as unknown as BrowserWindow, { shown: false })
    const listener = vi.fn()
    const stop = companion.onChange(listener)

    stop()
    companion.show()

    expect(listener).not.toHaveBeenCalled()
  })
})
