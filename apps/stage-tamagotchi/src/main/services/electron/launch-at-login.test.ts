import type { ShortcutDetails } from 'electron'

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execPath } from 'node:process'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { launchesAtLogin, setLaunchAtLogin } from './launch-at-login'

const mocks = vi.hoisted(() => ({ appData: '', isPackaged: false, isWindows: true }))

vi.mock('std-env', async importOriginal => ({
  ...await importOriginal<typeof import('std-env')>(),
  get isWindows() { return mocks.isWindows },
}))

/** Only Windows can write a real shortcut, so a file with its details stands in for it. */
vi.mock('electron', () => ({
  app: {
    getPath: () => mocks.appData,
    get isPackaged() { return mocks.isPackaged },
  },
  shell: {
    readShortcutLink: (path: string): ShortcutDetails => JSON.parse(readFileSync(path, 'utf8')),
    writeShortcutLink: (path: string, _operation: string, details: ShortcutDetails) => {
      writeFileSync(path, JSON.stringify(details))
      return true
    },
  },
}))

describe('launch at login', () => {
  let shortcut: string

  beforeEach(() => {
    mocks.appData = mkdtempSync(join(tmpdir(), 'airi-login-'))
    mocks.isPackaged = false
    mocks.isWindows = true
    const startup = join(mocks.appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    mkdirSync(startup, { recursive: true })
    shortcut = join(startup, 'AIRI.lnk')
    vi.stubEnv('AIRI_START_COMMAND', undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(mocks.appData, { recursive: true })
  })

  it('runs the start script of a checkout without the character, and turns off again', async () => {
    vi.stubEnv('AIRI_START_COMMAND', 'C:\\airi\\start-airi.bat')
    expect(launchesAtLogin()).toBe(false)

    expect(await setLaunchAtLogin(true)).toBe(true)
    expect(JSON.parse(readFileSync(shortcut, 'utf8'))).toMatchObject({ target: 'C:\\airi\\start-airi.bat', args: 'stay' })

    expect(await setLaunchAtLogin(false)).toBe(false)
    expect(() => readFileSync(shortcut)).toThrow()
  })

  it('starts an installed app itself in the background', async () => {
    mocks.isPackaged = true

    expect(await setLaunchAtLogin(true)).toBe(true)
    expect(JSON.parse(readFileSync(shortcut, 'utf8'))).toMatchObject({ target: execPath, args: '--start-hidden' })
  })

  it('keeps the shortcut of another checkout when this app turns off', async () => {
    vi.stubEnv('AIRI_START_COMMAND', 'C:\\airi\\start-airi.bat')
    await setLaunchAtLogin(true)

    vi.stubEnv('AIRI_START_COMMAND', 'D:\\other\\start-airi.bat')
    expect(launchesAtLogin()).toBe(false)
    await setLaunchAtLogin(false)

    expect(JSON.parse(readFileSync(shortcut, 'utf8'))).toMatchObject({ target: 'C:\\airi\\start-airi.bat' })
  })

  it('offers nothing to a checkout without a start script', async () => {
    expect(await setLaunchAtLogin(true)).toBeUndefined()
    expect(() => readFileSync(shortcut)).toThrow()
  })

  it('offers nothing outside Windows', () => {
    mocks.isWindows = false
    mocks.isPackaged = true

    expect(launchesAtLogin()).toBeUndefined()
  })
})
