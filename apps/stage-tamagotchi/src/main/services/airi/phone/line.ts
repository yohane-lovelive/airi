import type { WebSocketHooks, WebSocketPeer } from 'h3'

import { randomUUID } from 'node:crypto'

import { secondsToMilliseconds } from 'date-fns'

import { PHONE_LINE_CLOSED } from '../../../../shared/phone/live'

/** A phone out of reach never answers the end of a line, so the socket goes after this time. */
const closeTimeoutMs = secondsToMilliseconds(1)

/** The window that runs the chat, as the line sees it. `line` is the id of one connection. */
export interface PhoneLineHost {
  opened: (line: string) => void
  received: (line: string, text: string) => void
  closed: (line: string) => void
}

/**
 * Passes the text between the page of one phone and the window that runs the chat.
 *
 * It does not read the text. The caller checks the phone before it asks for the hooks. One phone has the line at a time,
 * and a newer one takes it.
 */
export class PhoneLine {
  private host?: PhoneLineHost
  private current?: { id: string, deviceId: string, peer: WebSocketPeer }

  /** The window answers the phones from now on. A line from before has no state in the window, so it closes. */
  attach(host: PhoneLineHost): void {
    this.current?.peer.terminate()
    this.current = undefined
    this.host = host
  }

  /** The socket of a registered phone. */
  hooks(deviceId: string): Partial<WebSocketHooks> {
    const id = randomUUID()
    return {
      // The window still loads. The phone tries again.
      upgrade: () => this.host ? undefined : new Response(null, { status: 503 }),
      open: (peer) => {
        this.close(PHONE_LINE_CLOSED.taken)
        this.current = { id, deviceId, peer }
        this.host?.opened(id)
      },
      message: (_peer, message) => {
        if (this.current?.id === id)
          this.host?.received(id, message.text())
      },
      close: () => {
        if (this.current?.id !== id)
          return
        this.current = undefined
        this.host?.closed(id)
      },
    }
  }

  send(line: string, text: string): void {
    if (this.current?.id === line)
      this.current.peer.send(text)
  }

  /** Ends the line of a phone that the owner removed. */
  closeDevice(deviceId: string): void {
    if (this.current?.deviceId === deviceId)
      this.close(PHONE_LINE_CLOSED.removed)
  }

  close(code: number): void {
    const { current } = this
    if (!current)
      return
    this.current = undefined
    current.peer.close(code)
    setTimeout(() => current.peer.terminate(), closeTimeoutMs)
    this.host?.closed(current.id)
  }
}
