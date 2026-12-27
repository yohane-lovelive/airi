import { defineInvokeHandler } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/websocket/native'
import { errorMessageFrom } from '@moeru/std'

/**
 * Speaks Eventa over a line that the main process passes on as text.
 *
 * The adapter of Eventa needs a WebSocket, and the socket of the phone ends in the main process. So this gives it the
 * parts of a WebSocket that it uses.
 *
 * Returns:
 * - `receive` takes a frame of the phone.
 * - `close` ends the calls that still wait for the phone.
 */
export function createLineContext(send: (text: string) => void) {
  const socket: Pick<WebSocket, 'url' | 'send' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'> = {
    url: 'phone-line:',
    send: data => send(String(data)),
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
  }
  const { context } = createContext(socket as WebSocket)
  return {
    context,
    receive: (text: string) => socket.onmessage?.call(socket as WebSocket, new MessageEvent('message', { data: text })),
    close: () => socket.onclose?.call(socket as WebSocket, new CloseEvent('close')),
  }
}

export type LineContext = ReturnType<typeof createLineContext>['context']

/** An error that keeps its message in JSON. The usual one turns into an empty object there. */
class LineError extends Error {
  toJSON() {
    return { name: this.name, message: this.message }
  }
}

/** Answers a call of the phone. The owner reads the reason of a failure there. */
export function defineLineHandler<Response, Request>(line: LineContext, event: Parameters<typeof defineInvokeHandler<Response, Request>>[1], answer: (input: Request) => Response | Promise<Response>) {
  defineInvokeHandler(line, event, async (input) => {
    try {
      return await answer(input as Request)
    }
    catch (error) {
      throw new LineError(errorMessageFrom(error) ?? 'unknown', { cause: error })
    }
  })
}
