import type { PhoneCharacterSource } from '../../../../shared/eventa/phone'
import type { PhoneDevices } from './devices'
import type { PhoneLine } from './line'

import { secondsInDay } from 'date-fns/constants'
import { bodyLimit, defineWebSocketHandler, getCookie, H3, HTTPError, readValidatedBody, serveStatic, setCookie } from 'h3'

import { PHONE_PAGE, phoneRegistrationSchema } from '../../../../shared/phone'
import { PHONE_LINE_PATH } from '../../../../shared/phone/live'
import { pageFiles } from '../../../app/page-server'

const credentialCookie = 'airi-phone'
/** Chrome keeps a cookie for at most 400 days. Each visit starts the time again. */
const credentialMaxAge = 400 * secondsInDay

/** A registration is a code and a name. This is the only body that an unknown device can send. */
const registrationLimit = 4096

const securityHeaders = {
  // The physics engine and the decoders are WebAssembly. A model opens as blob addresses.
  'Content-Security-Policy': [
    'default-src \'self\'',
    'script-src \'self\' \'wasm-unsafe-eval\'',
    'style-src \'self\' \'unsafe-inline\'',
    'connect-src \'self\' blob: data:',
    'img-src \'self\' blob: data:',
    'font-src \'self\' data:',
    'worker-src \'self\' blob:',
    'object-src \'none\'',
    'base-uri \'none\'',
    'form-action \'none\'',
    'frame-ancestors \'none\'',
  ].join('; '),
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

/**
 * The entry for phones.
 *
 * It serves one page and its assets. The page holds no data. Everything under `/api` needs a registered phone, except the
 * registration. No other page of the app is here, so a phone reaches no settings and no keys.
 */
export function createPhoneApp(options: {
  getRoot: () => string
  devices: PhoneDevices
  /** The names under which a phone or this PC opens the page, with the port. */
  hosts: () => string[]
  line: PhoneLine
  character: {
    get: () => Promise<PhoneCharacterSource>
    read: (id: string) => Promise<Uint8Array | undefined>
  }
}): H3 {
  const files = pageFiles(options.getRoot)

  function remember(event: Parameters<typeof setCookie>[0], credential: string) {
    setCookie(event, credentialCookie, credential, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: credentialMaxAge })
  }

  return new H3()
    .use((event) => {
      const { headers, method } = event.req
      // A foreign page can point its own name at this PC. Its requests then carry that name.
      if (!options.hosts().includes(headers.get('host') ?? ''))
        throw new HTTPError({ status: 421 })
      // Tailscale Funnel opens a port to the internet. This entry is only for the devices of the owner.
      if (headers.has('tailscale-funnel-request'))
        throw new HTTPError({ status: 403 })
      // A foreign page can also open a socket, and a browser sends that request as a GET.
      if (((method !== 'GET' && method !== 'HEAD') || headers.has('upgrade')) && !options.hosts().includes(URL.parse(headers.get('origin') ?? '')?.host ?? ''))
        throw new HTTPError({ status: 403 })
      for (const [name, value] of Object.entries(securityHeaders))
        event.res.headers.set(name, value)
    })
    .get('/', event => serveStatic(event, { ...files, indexNames: [`/${PHONE_PAGE}`] }))
    .get('/assets/**', event => serveStatic(event, files))
    .post('/api/devices', async (event) => {
      const { code, name } = await readValidatedBody(event, phoneRegistrationSchema)
      const credential = options.devices.register(code, name, getCookie(event, credentialCookie))
      if (!credential)
        throw new HTTPError({ status: 403, message: 'This code no longer works.' })
      remember(event, credential)
      return { registered: true }
    }, { middleware: [bodyLimit(registrationLimit)] })
    .use('/api/**', (event) => {
      event.res.headers.set('Cache-Control', 'no-store')
      if (event.url.pathname === '/api/devices')
        return
      const credential = getCookie(event, credentialCookie)
      const deviceId = credential && options.devices.identify(credential)
      if (!deviceId)
        throw new HTTPError({ status: 401 })
      event.context.phoneDeviceId = deviceId
      remember(event, credential)
    })
    .get(PHONE_LINE_PATH, defineWebSocketHandler(event => options.line.hooks(event.context.phoneDeviceId as string)))
    .get('/api/character', () => options.character.get())
    .get('/api/character/models/:id', async (event) => {
      const data = await options.character.read(decodeURIComponent(event.context.params?.id ?? ''))
      if (!data)
        throw new HTTPError({ status: 404 })
      return new Response(new Uint8Array(data), { headers: { 'Content-Type': 'application/octet-stream' } })
    })
}
