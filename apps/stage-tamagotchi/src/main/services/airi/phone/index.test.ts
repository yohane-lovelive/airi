import type { TailscaleState } from './tailscale'

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createContext, defineInvoke } from '@moeru/eventa'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setupPhone } from '.'
import { phoneGetStatus, phoneSetEnabled, phoneStartPairing } from '../../../../shared/eventa/phone'

const mocks = vi.hoisted(() => ({
  saved: undefined as unknown,
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  readTailscale: vi.fn<() => Promise<TailscaleState>>(),
  serveOnTailnet: vi.fn(async () => {}),
  stopServingOnTailnet: vi.fn(async () => {}),
}))

vi.mock('electron', () => ({ BrowserWindow: {} }))
vi.mock('../../../libs/electron/window-context', () => ({ createWindowContext: vi.fn(), requireMainFrameSender: vi.fn() }))
vi.mock('../../../libs/electron/persistence', () => ({
  createConfig: () => ({ setup: () => {}, get: () => mocks.saved, update: (next: unknown) => mocks.saved = next }),
}))
vi.mock('../http-server/server', () => ({ createH3Server: () => ({ start: mocks.start, stop: mocks.stop }) }))
vi.mock('./tailscale', () => ({
  readTailscale: mocks.readTailscale,
  serveOnTailnet: mocks.serveOnTailnet,
  stopServingOnTailnet: mocks.stopServingOnTailnet,
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.saved = undefined
  mocks.readTailscale.mockResolvedValue({ state: 'ready', host: 'pc.example.ts.net' })
})

/** Starts the service as AIRI does. A dev start has no built pages. */
async function start(options: { built: boolean } = { built: true }) {
  const root = await mkdtemp(join(tmpdir(), 'airi-phone-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  if (options.built)
    await writeFile(join(root, 'phone.html'), '')
  const context = createContext()
  setupPhone(context as never, { getRuntime: () => undefined, getRoot: () => root })
  return {
    status: defineInvoke(context, phoneGetStatus),
    setEnabled: defineInvoke(context, phoneSetEnabled),
    startPairing: defineInvoke(context, phoneStartPairing),
  }
}

describe('setupPhone', () => {
  it('opens nothing until the owner turns it on', async () => {
    const phone = await start()

    expect(await phone.status()).toEqual({ enabled: false, connection: { state: 'off' }, devices: [] })
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.readTailscale).not.toHaveBeenCalled()
  })

  it('gives the address in the tailnet, also in the code for a phone', async () => {
    const phone = await start()

    expect((await phone.setEnabled({ enabled: true })).connection).toEqual({ state: 'ready', address: 'https://pc.example.ts.net:8443' })
    expect((await phone.startPairing()).url).toMatch(/^https:\/\/pc\.example\.ts\.net:8443\/#register=[\w-]{43}$/)
  })

  it('changes nothing in Tailscale while HTTPS is off, and connects on a new try', async () => {
    mocks.readTailscale.mockResolvedValueOnce({ state: 'no-https' })
    const phone = await start()

    expect((await phone.setEnabled({ enabled: true })).connection).toEqual({ state: 'tailscale-no-https' })
    expect(mocks.serveOnTailnet).not.toHaveBeenCalled()
    expect((await phone.setEnabled({ enabled: true })).connection.state).toBe('ready')
  })

  it('has no page for phones in a dev start', async () => {
    const phone = await start({ built: false })

    expect((await phone.setEnabled({ enabled: true })).connection).toEqual({ state: 'no-pages' })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('says why the phones cannot connect', async () => {
    const phone = await start()

    mocks.start.mockRejectedValueOnce(new Error('EADDRINUSE'))
    expect((await phone.setEnabled({ enabled: true })).connection).toEqual({ state: 'port-in-use' })

    mocks.serveOnTailnet.mockRejectedValueOnce(new Error('Serve is not enabled on your tailnet.'))
    expect((await phone.setEnabled({ enabled: true })).connection).toEqual({ state: 'failed', message: 'Serve is not enabled on your tailnet.' })
  })

  it('connects again after a restart, and still closes the port in Tailscale when that failed', async () => {
    await (await start()).setEnabled({ enabled: true })
    mocks.readTailscale.mockResolvedValue({ state: 'stopped' })
    const phone = await start()
    await vi.waitFor(async () => expect((await phone.status()).connection).toEqual({ state: 'tailscale-stopped' }))

    expect(await phone.setEnabled({ enabled: false })).toMatchObject({ enabled: false, connection: { state: 'off' } })

    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(mocks.stopServingOnTailnet).toHaveBeenCalledExactlyOnceWith({ httpsPort: 8443 })
  })

  it('leaves a port alone that AIRI did not open', async () => {
    mocks.readTailscale.mockResolvedValue({ state: 'no-https' })
    const phone = await start()
    await phone.setEnabled({ enabled: true })
    await phone.setEnabled({ enabled: false })

    expect(mocks.stopServingOnTailnet).not.toHaveBeenCalled()
  })
})
