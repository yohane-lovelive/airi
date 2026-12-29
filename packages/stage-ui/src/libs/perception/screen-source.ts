import type { ForegroundWindow } from './exclusion'

/**
 * How a window matches the app that the owner named for a commentary.
 *
 * - `app`: the window is a window of the app.
 * - `title`: the window of another app holds the name in its title, for example a tab of a browser.
 */
export type AppWindowMatch = 'app' | 'title'

/**
 * Tells how a window matches the app of a commentary. Case does not count, and a part of the app name or of the title
 * counts, so "League" finds "League of Legends" and a title finds a window of a browser.
 *
 * A window with no app name has only its title, so its title counts as the app name. On Windows, the window list
 * cannot name the app of some windows, for example the launcher of a game.
 *
 * @example
 * appWindowMatch({ app: 'Browser', title: 'Demo Arena guide - Browser' }, 'demo arena')
 * // => 'title'
 * appWindowMatch({ app: '', title: 'Demo Arena' }, 'demo arena')
 * // => 'app'
 */
export function appWindowMatch(window: Pick<ForegroundWindow, 'app' | 'title'>, app: string): AppWindowMatch | undefined {
  const wanted = app.trim().toLowerCase()
  if (!wanted)
    return undefined
  if (window.app.toLowerCase().includes(wanted))
    return 'app'
  if (!window.title.toLowerCase().includes(wanted))
    return undefined
  return window.app.trim() ? 'title' : 'app'
}

/**
 * Whether a window belongs to the app that the owner named for a commentary, by its app name or by its title.
 *
 * The capture finds the window and the runner checks the window in front with this one rule. A live check on
 * 2026-11-04 found that the front check read only the app name, so a commentary of a title never took a frame.
 *
 * @example
 * windowOfApp({ app: 'Electron', title: 'DEMO ARENA' }, 'demo arena')
 * // => true
 */
export function windowOfApp(window: Pick<ForegroundWindow, 'app' | 'title'>, app: string): boolean {
  return appWindowMatch(window, app) !== undefined
}

/**
 * Picks the window that a commentary of an app captures. While a window of the app is open, a window of another app
 * does not count by its title. A live check on 2026-11-21 captured a browser tab about a game instead of its launcher.
 *
 * @param open The open windows, front to back.
 * @param app The name that the owner gave for the commentary.
 * @param windowId The window to keep while it is open and counts. Without it, the front window that counts wins.
 *
 * @example
 * pickWindowOfApp([{ id: 1, app: 'Browser', title: 'Game guide' }, { id: 2, app: '', title: 'Game' }], 'game')
 * // => { window: { id: 2, app: '', title: 'Game' }, match: 'app' }
 */
export function pickWindowOfApp<W extends Pick<ForegroundWindow, 'app' | 'title'> & { readonly id: number }>(open: readonly W[], app: string, windowId?: number): { window: W, match: AppWindowMatch } | undefined {
  const matches = open.flatMap((window) => {
    const match = appWindowMatch(window, app)
    return match ? [{ window, match }] : []
  })
  const ofApp = matches.filter(candidate => candidate.match === 'app')
  const candidates = ofApp.length ? ofApp : matches
  return candidates.find(candidate => candidate.window.id === windowId) ?? candidates[0]
}

/** A capture that a screen source started. */
export interface ScreenCapture {
  /** The stream, with a live video track. */
  readonly stream: MediaStream
  /** The handle of the captured window, where the device tells it. A display and a share of the web have none. */
  readonly windowId?: number
  /** How the captured window matches the app, where the device tells it. */
  readonly match?: AppWindowMatch
}

/**
 * Where an app captures the screen. Each app passes its own source to the perception runner.
 *
 * - The desktop app captures a display without a prompt, and it knows the window in front.
 * - The web app asks the owner to choose a share after each page load, so a start needs a click.
 */
export interface ScreenSource {
  /** Whether this device can capture the screen. A phone browser cannot. */
  readonly supported: boolean
  /** Whether a start must run inside a click of the owner. */
  readonly needsGesture: boolean
  /**
   * Starts a capture. With `app`, the desktop captures one window of that app only, for example the game of a
   * commentary: the window that `windowId` names while it is open, or else the front window of the app. A window of
   * another app counts by its title only while no window of the app is open. The web captures the share that the
   * owner chooses.
   */
  start: (options?: { app?: string, windowId?: number }) => Promise<ScreenCapture>
  /** Whether a window of the app is still open. Undefined where the device cannot tell it. */
  windowOpen?: (app: string) => Promise<boolean>
  /** How the best open window matches the app, as {@link pickWindowOfApp} picks it. Undefined without one. */
  windowMatch?: (app: string) => Promise<AppWindowMatch | undefined>
  /** The front window of another app, while a window of AIRI itself is in front. Undefined without one. */
  behindOwn?: () => Promise<ForegroundWindow | undefined>
  /** The window in front. Undefined where the device cannot tell it, for example on the web. */
  foreground?: () => Promise<ForegroundWindow | undefined>
  /**
   * Calls the listener with `true` when the screen locks or the device sleeps, and with `false` when it comes back.
   * Resolves to a function that removes the listener.
   */
  onInterrupt?: (listener: (interrupted: boolean) => void) => () => void
}
