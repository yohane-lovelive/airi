import type { AddressInfo } from 'node:net'

import type { PhoneLineHost } from './line'

import { createServer } from 'node:net'

import { plugin as ws } from 'crossws/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PHONE_LINE_CLOSED, PHONE_LINE_PATH } from '../../../../shared/phone/live'
import { createH3Server } from '../http-server/server'
import { PhoneDevices } from './devices'
import { PhoneLine } from './line'
import { createPhoneApp } from './server'

/** Reads a free port, because the entry checks the host with its port. */
async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise(resolve => probe.close(resolve))
  return port
}

let stored: Parameters<ConstructorParameters<typeof PhoneDevices>[0]['save']>[0]
let devices: PhoneDevices
let line: PhoneLine
let host: { [K in keyof PhoneLineHost]: ReturnType<typeof vi.fn<PhoneLineHost[K]>> }
let server: ReturnType<typeof createH3Server>
let address: string
const sockets: WebSocket[] = []

beforeEach(async () => {
  stored = []
  devices = new PhoneDevices({ load: () => stored, save: next => stored = next })
  line = new PhoneLine()
  host = { opened: vi.fn(), received: vi.fn(), closed: vi.fn() }
  const port = await freePort()
  address = `localhost:${port}`
  server = createH3Server({
    port,
    plugins: [ws({ options: { node: { serverOptions: { maxPayload: 1024 } } } })],
    app: createPhoneApp({
      getRoot: () => 'unused',
      devices,
      line,
      hosts: () => [address],
      character: { get: async () => ({ language: 'ja' }), read: async () => undefined },
    }),
  })
  await server.start()
})

afterEach(async () => {
  for (const socket of sockets.splice(0))
    socket.close()
  line.close(PHONE_LINE_CLOSED.quit)
  await server.stop()
})

/** A phone that the owner registered. */
function newPhone() {
  const credential = devices.register(devices.startPairing().code, 'Android Pixel')!
  return { id: credential.split('.')[0]!, headers: { cookie: `airi-phone=${credential}`, origin: `http://${address}` } }
}

/** Opens the line and settles when the socket opens or closes. Node, unlike a browser, lets the caller set the headers. */
async function open(headers: Record<string, string>) {
  // The type of the browser knows no headers. The socket of Node takes them in its second argument.
  const socket = new WebSocket(`ws://${address}${PHONE_LINE_PATH}`, { headers } as unknown as string[])
  sockets.push(socket)
  const closed = new Promise<number>(resolve => socket.addEventListener('close', event => resolve(event.code)))
  const texts: string[] = []
  socket.addEventListener('message', event => texts.push(String(event.data)))
  const opened = await Promise.race([
    new Promise<boolean>(resolve => socket.addEventListener('open', () => resolve(true))),
    closed.then(() => false),
  ])
  return { socket, opened, closed, texts }
}

describe('phone line', () => {
  it('passes the text between a registered phone and the window that runs the chat', async () => {
    line.attach(host)
    const phone = await open(newPhone().headers)
    expect(phone.opened).toBe(true)
    await vi.waitFor(() => expect(host.opened).toHaveBeenCalledOnce())
    const [id] = host.opened.mock.calls[0]!

    phone.socket.send('from the phone')
    await vi.waitFor(() => expect(host.received).toHaveBeenCalledExactlyOnceWith(id, 'from the phone'))
    line.send(id, 'from the window')
    line.send('an earlier line', 'lost')
    await vi.waitFor(() => expect(phone.texts).toEqual(['from the window']))

    phone.socket.close()
    await vi.waitFor(() => expect(host.closed).toHaveBeenCalledExactlyOnceWith(id))
  })

  it('refuses an unknown device, a foreign page, and a window that is not ready', async () => {
    const { headers } = newPhone()
    expect((await open(headers)).opened).toBe(false)

    line.attach(host)
    expect((await open({ origin: headers.origin })).opened).toBe(false)
    expect((await open({ ...headers, cookie: 'airi-phone=made.up' })).opened).toBe(false)
    expect((await open({ ...headers, origin: 'https://evil.example' })).opened).toBe(false)
    expect((await open({ cookie: headers.cookie })).opened).toBe(false)
    expect(host.opened).not.toHaveBeenCalled()

    expect((await open(headers)).opened).toBe(true)
  })

  it('gives the line to the newest page', async () => {
    line.attach(host)
    const first = await open(newPhone().headers)
    const second = await open(newPhone().headers)

    expect(await first.closed).toBe(PHONE_LINE_CLOSED.taken)
    expect(host.closed).toHaveBeenCalledExactlyOnceWith(host.opened.mock.calls[0]![0])
    second.socket.send('still here')
    await vi.waitFor(() => expect(host.received).toHaveBeenCalledExactlyOnceWith(host.opened.mock.calls[1]![0], 'still here'))
  })

  it('ends the line of a phone that the owner removed, and no other line', async () => {
    line.attach(host)
    const { id, headers } = newPhone()
    const phone = await open(headers)
    await vi.waitFor(() => expect(host.opened).toHaveBeenCalledOnce())

    line.closeDevice('another phone')
    expect(host.closed).not.toHaveBeenCalled()
    line.closeDevice(id)

    expect(await phone.closed).toBe(PHONE_LINE_CLOSED.removed)
    expect(host.closed).toHaveBeenCalledOnce()
  })

  it('ends a line when the page of the window loads again, so the phone starts over', async () => {
    line.attach(host)
    const phone = await open(newPhone().headers)
    line.attach({ ...host })

    expect(await phone.closed).not.toBe(PHONE_LINE_CLOSED.taken)
  })

  it('ends a line that sends too much at once', async () => {
    line.attach(host)
    const phone = await open(newPhone().headers)
    phone.socket.send('x'.repeat(2000))

    await phone.closed
    expect(host.received).not.toHaveBeenCalled()
  })
})
