import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { WebContents } from 'electron'

import type { PhoneConnection, PhoneStatus } from '../../../../shared/eventa/phone'

import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvoke, defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { Mutex } from 'async-mutex'
import { minutesToMilliseconds } from 'date-fns'
import { BrowserWindow } from 'electron'
import { array, boolean, object } from 'valibot'

import { phoneCharacterGet, phoneCharacterRead, phoneGetStatus, phoneRemoveDevice, phoneSetEnabled, phoneStartPairing } from '../../../../shared/eventa/phone'
import { PHONE_PAGE, PHONE_REGISTER_HASH } from '../../../../shared/phone'
import { createConfig } from '../../../libs/electron/persistence'
import { createWindowContext, requireMainFrameSender } from '../../../libs/electron/window-context'
import { createH3Server } from '../http-server/server'
import { PhoneDevices, storedDeviceSchema } from './devices'
import { createPhoneApp } from './server'
import { readTailscale, serveOnTailnet, stopServingOnTailnet } from './tailscale'

/** The port on this PC. Tailscale sends the requests of the phones to it. */
const localPort = 6130
/** The port in the tailnet. The usual port 443 stays free for other things that the owner serves. */
const httpsPort = 8443
/** A window that still loads has no handler, so its call never ends without a limit. */
const characterTimeoutMs = minutesToMilliseconds(1)

/**
 * Registers the entry for the phones of the owner.
 *
 * The entry listens only on this PC, and Tailscale brings the phones to it. It is closed until the owner turns it on.
 *
 * Returns:
 * - `dispose` closes the entry. Tailscale keeps the port open for the next start of AIRI.
 */
export function setupPhone(context: ReturnType<typeof createContext>['context'], options: {
  /** The window that hosts the character. */
  getRuntime: () => WebContents | undefined
  /** The folder of the built pages. */
  getRoot: () => string
}) {
  const log = useLogg('main/phone').useGlobalConfig()
  const defaults = { enabled: false, served: false, devices: [] }
  const config = createConfig('phone', 'v1.json', object({
    enabled: boolean(),
    /** Whether Tailscale still sends a port to AIRI. It outlives AIRI, so AIRI must close it even after a restart. */
    served: boolean(),
    devices: array(storedDeviceSchema),
  }), { default: defaults, autoHeal: true })
  config.setup()

  function read() {
    return config.get() ?? defaults
  }

  const devices = new PhoneDevices({
    load: () => read().devices,
    save: devices => config.update({ ...read(), devices }),
  })

  /** Calls the page that hosts the character. */
  async function withRuntime<T>(call: (context: ReturnType<typeof createWindowContext>['context'], signal: AbortSignal) => Promise<T>): Promise<T> {
    const runtime = options.getRuntime()
    const window = runtime && !runtime.isDestroyed() ? BrowserWindow.fromWebContents(runtime) : null
    if (!window || window.isDestroyed())
      throw new Error('The window that hosts the character is not open.')
    const { context: windowContext, dispose } = createWindowContext(window)
    try {
      return await call(windowContext, AbortSignal.timeout(characterTimeoutMs))
    }
    finally {
      await dispose()
    }
  }

  let connection: PhoneConnection = { state: 'off' }

  const server = createH3Server({
    port: localPort,
    app: createPhoneApp({
      getRoot: options.getRoot,
      devices,
      hosts: () => [`localhost:${localPort}`, ...connection.state === 'ready' ? [new URL(connection.address).host] : []],
      character: {
        get: () => withRuntime((windowContext, signal) => defineInvoke(windowContext, phoneCharacterGet)(undefined, { signal })),
        read: async id => (await withRuntime((windowContext, signal) => defineInvoke(windowContext, phoneCharacterRead)({ id }, { signal })))?.data,
      },
    }),
  })

  async function open(): Promise<PhoneConnection> {
    if (!existsSync(join(options.getRoot(), PHONE_PAGE)))
      return { state: 'no-pages' }
    try {
      await server.start()
    }
    catch (error) {
      log.withError(error).warn('Failed to open the port for phones')
      return { state: 'port-in-use' }
    }
    const tailscale = await readTailscale()
    if (tailscale.state !== 'ready')
      return { state: `tailscale-${tailscale.state}` }
    await serveOnTailnet({ httpsPort, localPort })
    config.update({ ...read(), served: true })
    return { state: 'ready', address: `https://${tailscale.host}:${httpsPort}` }
  }

  /** The start, the switch, and a repeated try can come together. Each waits for the one before it. */
  const changes = new Mutex()

  async function connect() {
    await changes.runExclusive(async () => {
      try {
        connection = await open()
      }
      catch (error) {
        log.withError(error).warn('Failed to connect the phones through Tailscale')
        connection = { state: 'failed', message: errorMessageFrom(error) ?? '' }
      }
    })
  }

  async function disconnect() {
    await changes.runExclusive(async () => {
      connection = { state: 'off' }
      await server.stop()
      // The closed port already keeps the phones out, so a refusal of Tailscale only leaves an address without an answer.
      if (!read().served)
        return
      try {
        await stopServingOnTailnet({ httpsPort })
        config.update({ ...read(), served: false })
      }
      catch (error) {
        log.withError(error).warn('Failed to close the port in Tailscale')
      }
    })
  }

  function status(): PhoneStatus {
    return { enabled: read().enabled, connection, devices: devices.list() }
  }

  defineInvokeHandler(context, phoneGetStatus, () => status())
  defineInvokeHandler(context, phoneSetEnabled, async ({ enabled }, invocation) => {
    requireMainFrameSender(invocation)
    config.update({ ...read(), enabled })
    await (enabled ? connect() : disconnect())
    return status()
  })
  defineInvokeHandler(context, phoneStartPairing, (_, invocation) => {
    requireMainFrameSender(invocation)
    const { code, expiresAt } = devices.startPairing()
    const address = connection.state === 'ready' ? connection.address : `http://localhost:${localPort}`
    return { url: `${address}/${PHONE_REGISTER_HASH}${code}`, expiresAt }
  })
  defineInvokeHandler(context, phoneRemoveDevice, ({ id }, invocation) => {
    requireMainFrameSender(invocation)
    devices.remove(id)
    return status()
  })

  if (read().enabled)
    void connect()

  return { dispose: () => server.stop() }
}
