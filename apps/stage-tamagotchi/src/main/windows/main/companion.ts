import type { BrowserWindow } from 'electron'

import { showWindow } from '../../libs/electron/focus'

/** The app starts in the background with this argument. The character is away until the owner shows her. */
export const START_HIDDEN_ARGUMENT = '--start-hidden'

/**
 * Knows whether the character stands on the desktop, and shows her or puts her away.
 *
 * The main window holds her, so `shown` follows `show()` and `hide()` of that window, whoever calls them. A minimized
 * window is not hidden. The owner can minimize it and still watch her on the Unity stage.
 *
 * The window shows only after its first frame. `shown` is true before that, so the page does not first start as if she
 * were away.
 */
export class Companion {
  private current: boolean
  private readonly listeners = new Set<(shown: boolean) => void>()

  constructor(private readonly window: BrowserWindow, options: { shown: boolean }) {
    this.current = options.shown
    window.on('show', () => this.update(true))
    window.on('hide', () => this.update(false))
  }

  get shown(): boolean {
    return this.current
  }

  show(): void {
    showWindow(this.window)
  }

  /** Hides the window. AIRI goes on in the background until the owner quits it. */
  putAway(): void {
    this.window.hide()
  }

  /** Returns a function that removes the listener. */
  onChange(listener: (shown: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private update(shown: boolean): void {
    // Each focus from the tray calls `show()` again.
    if (shown === this.current)
      return
    this.current = shown
    for (const listener of this.listeners)
      listener(shown)
  }
}
