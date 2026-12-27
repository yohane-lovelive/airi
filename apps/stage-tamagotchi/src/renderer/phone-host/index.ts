import type { useElectronEventaContext } from '@proj-airi/electron-vueuse'

import { defineInvoke } from '@moeru/eventa'
import { effectScope } from 'vue'

import { phoneLineAttach, phoneLineClosed, phoneLineOpened, phoneLineReceived, phoneLineSend } from '../../shared/eventa/phone'
import { usePhoneSessions } from './session'
import { createLineContext } from './socket'

/**
 * Answers the phone of the owner. Only the main window can do it, because it runs the chat and the voice.
 *
 * Call it in the setup of a component, as `usePhoneSessions` needs it.
 *
 * Returns:
 * - `idleMs` is the time since the owner last touched the page on the phone.
 */
export function initializePhoneHost(app: ReturnType<typeof useElectronEventaContext>['value']) {
  let current: { id: string, receive: (text: string) => void, close: () => void } | undefined
  let touchedAt = Number.NEGATIVE_INFINITY
  const send = defineInvoke(app, phoneLineSend)
  const serve = usePhoneSessions(app)

  function open(id: string) {
    current?.close()
    const scope = effectScope(true)
    const line = createLineContext((text) => {
      void send({ line: id, text }).catch(error => console.warn('[phone] A frame did not leave this window:', error))
    })
    current = {
      id,
      receive: line.receive,
      close: () => {
        scope.stop()
        line.close()
      },
    }
    scope.run(() => serve(line.context, at => touchedAt = Math.max(touchedAt, at)))
  }

  app.on(phoneLineOpened, ({ body }) => {
    if (body)
      open(body.line)
  })
  app.on(phoneLineReceived, ({ body }) => {
    if (body && body.line === current?.id)
      current.receive(body.text)
  })
  app.on(phoneLineClosed, ({ body }) => {
    if (body?.line !== current?.id)
      return
    current?.close()
    current = undefined
  })
  void defineInvoke(app, phoneLineAttach)().catch(error => console.warn('[phone] Failed to take the lines of the phones:', error))

  return { idleMs: () => Date.now() - touchedAt }
}
