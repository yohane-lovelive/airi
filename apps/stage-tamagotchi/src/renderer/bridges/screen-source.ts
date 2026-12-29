import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'
import type { ScreenCapture, ScreenSource } from '@proj-airi/stage-ui/libs/perception/screen-source'

import { defineInvoke } from '@moeru/eventa'
import { electronEvents } from '@proj-airi/electron-eventa'
import { useElectronScreenCapture } from '@proj-airi/electron-screen-capture/vue'
import { pickWindowOfApp, windowOfApp } from '@proj-airi/stage-ui/libs/perception/screen-source'

import { electronForegroundWindow, electronOpenWindows } from '../../shared/eventa'

/**
 * Lets screen perception capture the screen of the desktop.
 *
 * The capture takes the primary display without a prompt. A commentary captures one window of its app only. The main
 * process reads the window in front with its handle, so the exclusion list works also on a full display, and a
 * commentary can tell another window of its app. A screen lock or sleep interrupts the capture until the owner is back.
 */
export function createElectronScreenSource(context: ReturnType<typeof useElectronEventaContext>['value']): ScreenSource {
  const foregroundWindow = defineInvoke(context, electronForegroundWindow)
  const openWindows = defineInvoke(context, electronOpenWindows)
  // The capture needs only the ID of a source. By default, Electron also takes a thumbnail of each source. On Windows,
  // each window that Windows Graphics Capture cannot capture then costs about 1.3 seconds and logs
  // "Failed to start capture". A capture start reads the sources two times.
  const noThumbnail = { width: 0, height: 0 }
  const displays = useElectronScreenCapture(context, { types: ['screen'], thumbnailSize: noThumbnail })
  const windows = useElectronScreenCapture(context, { types: ['window'], thumbnailSize: noThumbnail })
  const capture = () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })

  /**
   * Captures one window of an app: the window of `windowId` while it is open, or else the front window of the app.
   * A window of another app with the name in its title counts only while no window of the app is open.
   * Windows names its window sources by the window handle.
   */
  async function startWindow(app: string, windowId?: number): Promise<ScreenCapture> {
    const target = pickWindowOfApp(await openWindows(), app, windowId)
    if (!target)
      throw new Error(`No open window of ${app}.`)
    const stream = await windows.selectWithSource((sources) => {
      const source = sources.find(candidate => candidate.id.startsWith(`window:${target.window.id}:`))
      if (!source)
        throw new Error(`The window of ${app} cannot be captured.`)
      return source.id
    }, capture)
    return { stream, windowId: target.window.id, match: target.match }
  }

  return {
    supported: true,
    needsGesture: false,
    start: async options => options?.app
      ? startWindow(options.app, options.windowId)
      : {
          stream: await displays.selectWithSource(
            // The first screen source is the primary display.
            (sources) => {
              const display = sources.find(source => source.id.startsWith('screen:'))
              if (!display)
                throw new Error('No display to capture.')
              return display.id
            },
            capture,
          ),
        },
    windowOpen: async app => (await openWindows()).some(window => windowOfApp(window, app)),
    windowMatch: async app => pickWindowOfApp(await openWindows(), app)?.match,
    // A window without an app name comes from the list of window sources, and that list has no order.
    behindOwn: async () => (await openWindows()).find(window => !window.own && window.app),
    foreground: async () => {
      const window = await foregroundWindow()
      return window ? { id: window.id, title: window.title, app: window.app, path: window.path, own: window.own } : undefined
    },
    onInterrupt: (listener) => {
      const stops = [
        context.on(electronEvents.powerMonitor.lockScreen, () => listener(true)),
        context.on(electronEvents.powerMonitor.suspended, () => listener(true)),
        context.on(electronEvents.powerMonitor.unlockScreen, () => listener(false)),
        context.on(electronEvents.powerMonitor.resumed, () => listener(false)),
      ]
      return () => {
        for (const stop of stops)
          stop()
      }
    },
  }
}
