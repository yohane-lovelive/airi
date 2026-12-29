import type { ScreenCaptureSetSourceRequest } from '@proj-airi/electron-screen-capture'
import type { SourcesOptions } from 'electron'

import type { DesktopWindowInfo } from '../../shared/eventa'

import { createContext, defineInvokeHandler } from '@moeru/eventa'
import { screenCapture } from '@proj-airi/electron-screen-capture'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { electronOpenWindows } from '../../shared/eventa'
import { createElectronScreenSource } from './screen-source'

/** The context type of the renderer, so the in-memory context can stand for it. */
type RendererContext = Parameters<typeof createElectronScreenSource>[0]

const noThumbnail = { width: 0, height: 0 }
const sources = [
  { id: 'screen:1:0', name: 'Screen 1', display_id: '1' },
  { id: 'window:4242:0', name: 'Game', display_id: '' },
  { id: 'window:77:0', name: 'Notes', display_id: '' },
]

// NOTICE:
// The main process lists the windows and the capture sources, and it answers `getDisplayMedia` with the chosen source.
// An in-memory Eventa context carries the same invokes, and a canvas stream stands for the capture of Electron.
// Removal condition: browser tests running inside an Electron renderer.
let context: RendererContext
let openWindows: DesktopWindowInfo[]
let sourceReads: SourcesOptions[]
let sourceRequests: ScreenCaptureSetSourceRequest[]
let streams: MediaStream[]

beforeEach(() => {
  context = createContext()
  openWindows = [
    { id: 77, title: 'Notes', app: 'Notes', path: '', own: false },
    { id: 4242, title: 'Game', app: 'Game', path: '', own: false },
  ]
  sourceReads = []
  sourceRequests = []
  streams = []
  defineInvokeHandler(context, electronOpenWindows, () => openWindows)
  defineInvokeHandler(context, screenCapture.getSources, (options) => {
    sourceReads.push(options)
    return sources.filter(source => options.types.some(type => source.id.startsWith(`${type}:`)))
  })
  defineInvokeHandler(context, screenCapture.setSource, (request) => {
    sourceRequests.push(request)
    return 'handle-1'
  })
  defineInvokeHandler(context, screenCapture.resetSource, () => {})
  vi.spyOn(navigator.mediaDevices, 'getDisplayMedia').mockImplementation(async () => {
    const stream = document.createElement('canvas').captureStream(1)
    streams.push(stream)
    return stream
  })
})

afterEach(() => {
  for (const stream of streams) {
    for (const track of stream.getTracks())
      track.stop()
  }
  vi.restoreAllMocks()
})

function screenSource() {
  return createElectronScreenSource(context)
}

describe('electron screen source', () => {
  it('captures the window of the app by its handle', async () => {
    const capture = await screenSource().start({ app: 'Game' })

    expect(capture.windowId).toBe(4242)
    expect(capture.stream).toBe(streams[0])
    expect(sourceRequests.map(request => request.sourceId)).toEqual(['window:4242:0'])
  })

  it('keeps the window of the given handle while it is open', async () => {
    openWindows = [
      { id: 4242, title: 'Game', app: 'Game', path: '', own: false },
      { id: 77, title: 'Game launcher', app: 'Game', path: '', own: false },
    ]

    const capture = await screenSource().start({ app: 'Game', windowId: 77 })

    expect(capture.windowId).toBe(77)
    expect(sourceRequests.map(request => request.sourceId)).toEqual(['window:77:0'])
  })

  it('captures the launcher with no app name, not a browser tab with the name in its title', async () => {
    // ROOT CAUSE:
    //
    // If a browser tab held the name of a game, the commentary captured the browser.
    // This happens because the launcher has no app name and comes last in the window list.
    //
    // We fixed this by picking a window of the app first.
    openWindows = [
      { id: 77, title: 'Game guide - Browser', app: 'Browser', path: '', own: false },
      { id: 4242, title: 'Game', app: '', path: '', own: false },
    ]

    const capture = await screenSource().start({ app: 'Game' })

    expect(capture.windowId).toBe(4242)
    expect(capture.match).toBe('app')
    expect(sourceRequests.map(request => request.sourceId)).toEqual(['window:4242:0'])
  })

  it('captures a browser tab by its title while no window of the app is open', async () => {
    openWindows = [{ id: 77, title: 'Game guide - Browser', app: 'Browser', path: '', own: false }]

    const capture = await screenSource().start({ app: 'Game' })

    expect(capture.windowId).toBe(77)
    expect(capture.match).toBe('title')
  })

  it('tells how an open window matches an app, and which app is behind the windows of AIRI', async () => {
    openWindows = [
      { id: 1, title: 'Chat', app: 'Electron', path: '', own: true },
      { id: 77, title: 'Game guide - Browser', app: 'Browser', path: '', own: false },
      { id: 4242, title: 'Launcher', app: '', path: '', own: false },
    ]
    const source = screenSource()

    expect(await source.windowMatch?.('Game')).toBe('title')
    expect(await source.windowMatch?.('Browser')).toBe('app')
    expect(await source.windowMatch?.('Other')).toBeUndefined()
    expect(await source.behindOwn?.()).toMatchObject({ app: 'Browser' })
  })

  it('reads the window sources with no thumbnail', async () => {
    // ROOT CAUSE:
    //
    // If a window capture starts, Electron takes a thumbnail of each open window.
    // This happens because the source options had no `thumbnailSize`. On Windows, a window that
    // cannot be captured then costs about 1.3 seconds.
    //
    // We fixed this by asking for a thumbnail of no size.
    await screenSource().start({ app: 'Game' })

    expect(sourceReads).toEqual([{ types: ['window'], thumbnailSize: noThumbnail }])
    // The main process reads the sources again with the options of the request, when it answers `getDisplayMedia`.
    expect(sourceRequests.map(request => request.options)).toEqual([{ types: ['window'], thumbnailSize: noThumbnail }])
  })

  it('captures the primary display with no thumbnail', async () => {
    const capture = await screenSource().start()

    expect(capture.stream).toBe(streams[0])
    expect(capture.windowId).toBeUndefined()
    expect(sourceReads).toEqual([{ types: ['screen'], thumbnailSize: noThumbnail }])
    expect(sourceRequests).toEqual([{ options: { types: ['screen'], thumbnailSize: noThumbnail }, sourceId: 'screen:1:0', timeout: undefined }])
  })

  it('rejects with no read of the sources while no window of the app is open', async () => {
    await expect(screenSource().start({ app: 'Editor' })).rejects.toThrow('No open window of Editor.')

    expect(sourceReads).toEqual([])
  })

  it('rejects when the window of the app is not a capture source', async () => {
    openWindows = [{ id: 9, title: 'Game', app: 'Game', path: '', own: false }]

    await expect(screenSource().start({ app: 'Game' })).rejects.toThrow('The window of Game cannot be captured.')

    expect(sourceRequests).toEqual([])
  })
})
