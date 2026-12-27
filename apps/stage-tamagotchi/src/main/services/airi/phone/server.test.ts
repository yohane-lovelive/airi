import type { StoredDevice } from './devices'

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { minutesToMilliseconds } from 'date-fns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PhoneDevices } from './devices'
import { PhoneLine } from './line'
import { createPhoneApp } from './server'

const host = 'pc.example.ts.net:8443'
const origin = `https://${host}`

let root: string
let stored: StoredDevice[]
let devices: PhoneDevices
let app: ReturnType<typeof createPhoneApp>

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  root = await mkdtemp(join(tmpdir(), 'airi-phone-'))
  await mkdir(join(root, 'assets'))
  await writeFile(join(root, 'phone.html'), '<title>phone</title>')
  await writeFile(join(root, 'index.html'), '<title>desktop</title>')
  await writeFile(join(root, 'assets', 'phone.js'), 'export {}')
  await writeFile(join(root, 'assets', 'manifest.webmanifest'), '{}')
  stored = []
  devices = new PhoneDevices({ load: () => stored, save: next => stored = next })
  app = createPhoneApp({
    getRoot: () => root,
    devices,
    line: new PhoneLine(),
    hosts: () => [host],
    character: {
      get: async () => ({ language: 'ja', model: { id: 'model/1', name: 'ENE', format: 'pmx-zip' }, look: { albedoGlow: 0.4 } }),
      read: async id => id === 'model/1' ? new Uint8Array([1, 2, 3]) : undefined,
    },
  })
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

function request(path: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}) {
  return app.request(`${origin}${path}`, { ...init, headers: { host, ...init.headers } })
}

function register(code: string, headers: Record<string, string> = {}) {
  return request('/api/devices', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ code, name: 'Android Pixel' }) })
}

async function registeredCookie() {
  const response = await register(devices.startPairing().code)
  return response.headers.get('set-cookie')!.split(';')[0]!
}

describe('phone entry', () => {
  it('serves the page for phones and its assets, and no other page of the app', async () => {
    expect(await (await request('/')).text()).toBe('<title>phone</title>')
    expect((await request('/assets/phone.js')).status).toBe(200)
    expect((await request('/assets/manifest.webmanifest')).headers.get('content-type')).toContain('application/manifest+json')
    expect((await request('/index.html')).status).toBe(404)
    expect((await request('/assets/..%2Findex.html')).status).toBe(404)
  })

  it('gives the character only to a registered phone', async () => {
    expect((await request('/api/character')).status).toBe(401)
    expect((await request('/api/character/models/model%2F1')).status).toBe(401)
    expect((await request('/api/character', { headers: { cookie: 'airi-phone=made.up' } })).status).toBe(401)
    expect((await request('/api/unknown')).status).toBe(401)

    const cookie = await registeredCookie()

    expect(await (await request('/api/character', { headers: { cookie } })).json()).toMatchObject({ model: { name: 'ENE' }, look: { albedoGlow: 0.4 } })
    const model = await request('/api/character/models/model%2F1', { headers: { cookie } })
    expect(new Uint8Array(await model.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect((await request('/api/character/models/another', { headers: { cookie } })).status).toBe(404)
  })

  it('keeps the credential away from scripts, other sites, and the settings file', async () => {
    const response = await register(devices.startPairing().code)
    const cookie = response.headers.get('set-cookie')!

    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/SameSite=Strict/)
    const secret = cookie.split(';')[0]!.split('.')[1]!
    expect(JSON.stringify(stored)).not.toContain(secret)
  })

  it('takes a code once, and only for five minutes', async () => {
    const { code } = devices.startPairing()
    expect((await register(code)).status).toBe(200)
    expect((await register(code)).status).toBe(403)

    const late = devices.startPairing().code
    vi.advanceTimersByTime(minutesToMilliseconds(5))
    expect((await register(late)).status).toBe(403)

    const replaced = devices.startPairing().code
    devices.startPairing()
    expect((await register(replaced)).status).toBe(403)
    expect(devices.list()).toHaveLength(1)
  })

  it('keeps one entry for a phone that registers again', async () => {
    const cookie = await registeredCookie()

    expect((await register(devices.startPairing().code, { cookie })).status).toBe(200)

    expect(devices.list()).toHaveLength(1)
    expect((await request('/api/character', { headers: { cookie } })).status).toBe(401)
  })

  it('stops a phone at once when the owner removes it, and keeps the others', async () => {
    const lost = await registeredCookie()
    const kept = await registeredCookie()

    devices.remove(devices.list()[0]!.id)

    expect((await request('/api/character', { headers: { cookie: lost } })).status).toBe(401)
    expect((await request('/api/character', { headers: { cookie: kept } })).status).toBe(200)
  })

  it('shows the owner when a phone was last used', async () => {
    const cookie = await registeredCookie()
    const { registeredAt } = devices.list()[0]!
    vi.advanceTimersByTime(minutesToMilliseconds(10))

    await request('/api/character', { headers: { cookie } })

    expect(devices.list()[0]).toMatchObject({ name: 'Android Pixel', registeredAt, seenAt: registeredAt + minutesToMilliseconds(10) })
  })

  it('refuses a foreign name for this PC, a request of another site, and the internet', async () => {
    const { code } = devices.startPairing()

    expect((await request('/', { headers: { host: 'evil.example' } })).status).toBe(421)
    expect((await register(code, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await request('/', { headers: { 'tailscale-funnel-request': '?1' } })).status).toBe(403)
    // The refusals did not use up the code.
    expect((await register(code)).status).toBe(200)
  })

  it('refuses a large body from an unknown device', async () => {
    const { code } = devices.startPairing()
    expect((await register(code + 'x'.repeat(5000))).status).toBeGreaterThanOrEqual(400)
    expect(devices.list()).toHaveLength(0)
  })
})
