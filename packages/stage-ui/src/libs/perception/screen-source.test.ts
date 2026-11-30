import { describe, expect, it } from 'vitest'

import { appWindowMatch, pickWindowOfApp, windowOfApp } from './screen-source'

describe('windowOfApp', () => {
  it('matches a part of the app name without case', () => {
    expect(windowOfApp({ app: 'League of Legends', title: 'League of Legends (TM) Client' }, 'league')).toBe(true)
  })

  // ROOT CAUSE:
  // The front check of a commentary read only the app name, so a commentary of a window title never took a frame.
  it('matches a part of the title, so a commentary can name a window of a browser or of Electron', () => {
    expect(windowOfApp({ app: 'Electron', title: 'DEMO ARENA' }, 'Demo Arena')).toBe(true)
  })

  it('does not match another window, or an empty name', () => {
    expect(windowOfApp({ app: 'Code', title: 'perception-runner.ts - airi' }, 'League')).toBe(false)
    expect(windowOfApp({ app: 'Code', title: 'airi' }, '  ')).toBe(false)
  })
})

describe('appWindowMatch', () => {
  it('tells a window of the app from a window of another app with the name in its title', () => {
    expect(appWindowMatch({ app: 'Demo Arena Client', title: 'Match' }, 'demo arena')).toBe('app')
    expect(appWindowMatch({ app: 'Browser', title: 'Demo Arena guide - Browser' }, 'demo arena')).toBe('title')
    expect(appWindowMatch({ app: 'Browser', title: 'News - Browser' }, 'demo arena')).toBeUndefined()
  })

  it('counts the title of a window with no app name as its app name', () => {
    expect(appWindowMatch({ app: '', title: 'Demo Arena' }, 'demo arena')).toBe('app')
    expect(appWindowMatch({ app: ' ', title: 'Notes' }, 'demo arena')).toBeUndefined()
  })
})

describe('pickWindowOfApp', () => {
  const browser = { id: 1, app: 'Browser', title: 'Demo Arena guide - Browser' }
  const launcher = { id: 2, app: '', title: 'Demo Arena' }
  const match = { id: 3, app: 'Demo Arena Client', title: 'Match' }

  it('picks the launcher with no app name, not the browser tab in front of it', () => {
    // ROOT CAUSE:
    //
    // If a browser tab held the name of a game, the commentary captured the browser.
    // This happens because each match counted the same, and the launcher comes last.
    //
    // We fixed this by counting such a title only while no window of the app is open.
    expect(pickWindowOfApp([browser, launcher], 'demo arena')).toEqual({ window: launcher, match: 'app' })
  })

  it('picks the front window of the app', () => {
    expect(pickWindowOfApp([browser, match, launcher], 'demo arena')).toEqual({ window: match, match: 'app' })
  })

  it('keeps the named window of the app while it is open', () => {
    expect(pickWindowOfApp([match, launcher], 'demo arena', 2)).toEqual({ window: launcher, match: 'app' })
    expect(pickWindowOfApp([match], 'demo arena', 2)).toEqual({ window: match, match: 'app' })
  })

  it('does not keep a browser tab while a window of the app is open', () => {
    expect(pickWindowOfApp([browser, launcher], 'demo arena', 1)).toEqual({ window: launcher, match: 'app' })
  })

  it('picks a window of another app by its title while no window of the app is open', () => {
    const second = { id: 4, app: 'Browser', title: 'Demo Arena wiki - Browser' }

    expect(pickWindowOfApp([browser, second], 'demo arena')).toEqual({ window: browser, match: 'title' })
    expect(pickWindowOfApp([browser, second], 'demo arena', 4)).toEqual({ window: second, match: 'title' })
  })

  it('picks nothing while no window matches', () => {
    expect(pickWindowOfApp([{ id: 5, app: 'Editor', title: 'Notes' }], 'demo arena')).toBeUndefined()
  })
})
