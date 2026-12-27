import type { PhoneCharacterModel } from '../phone'

import { defineEventa, defineInvokeEventa } from '@moeru/eventa'

/** A phone that the owner registered. */
export interface PhoneDevice {
  id: string
  name: string
  registeredAt: number
  /** The last time that the phone used AIRI. */
  seenAt: number
}

/**
 * Whether a phone can reach AIRI now.
 * - `off`: the owner did not turn it on.
 * - `ready`: a registered phone can open `address`.
 * - `no-pages`: this app has no built pages, as in the dev mode.
 * - `port-in-use`: another program holds the port on this PC.
 * - `tailscale-missing`, `tailscale-stopped`, `tailscale-no-https`: the owner has a step left in Tailscale.
 * - `failed`: Tailscale refused. `message` holds its words.
 */
export type PhoneConnection
  = | { state: 'off' | 'no-pages' | 'port-in-use' | 'tailscale-missing' | 'tailscale-stopped' | 'tailscale-no-https' }
    | { state: 'ready', address: string }
    | { state: 'failed', message: string }

export interface PhoneStatus {
  enabled: boolean
  connection: PhoneConnection
  devices: PhoneDevice[]
}

export interface PhonePairing {
  /** The address for the QR code. It holds a code that registers one phone. */
  url: string
  expiresAt: number
}

/** What the window with the character tells about her. `look` belongs to the pages, and main only passes it on. */
export interface PhoneCharacterSource {
  language: string
  model?: PhoneCharacterModel
  look?: unknown
}

export const phoneGetStatus = defineInvokeEventa<PhoneStatus>('eventa:invoke:phone:get-status')
/** Opens or closes the entry for phones. A repeated `true` tries the connection again. */
export const phoneSetEnabled = defineInvokeEventa<PhoneStatus, { enabled: boolean }>('eventa:invoke:phone:set-enabled')
/** Makes a new code. The code before it stops working. */
export const phoneStartPairing = defineInvokeEventa<PhonePairing>('eventa:invoke:phone:start-pairing')
export const phoneRemoveDevice = defineInvokeEventa<PhoneStatus, { id: string }>('eventa:invoke:phone:remove-device')

/** Main asks the window that hosts the character. */
export const phoneCharacterGet = defineInvokeEventa<PhoneCharacterSource>('eventa:invoke:phone:character-get')
/** The file of the model, or `undefined` when the character has another model now. */
export const phoneCharacterRead = defineInvokeEventa<{ data: Uint8Array } | undefined, { id: string }>('eventa:invoke:phone:character-read')

/**
 * The live line of a phone, which the main process passes to the window that runs the chat. `line` is the id of one
 * connection, and `text` is a frame that only the two pages read.
 */
export interface PhoneLineFrame {
  line: string
  text: string
}
/** The window takes the lines of the phones from now on. No phone gets a line before that. */
export const phoneLineAttach = defineInvokeEventa<void>('eventa:invoke:phone:line-attach')
export const phoneLineSend = defineInvokeEventa<void, PhoneLineFrame>('eventa:invoke:phone:line-send')
export const phoneLineOpened = defineEventa<{ line: string }>('eventa:event:phone:line-opened')
export const phoneLineReceived = defineEventa<PhoneLineFrame>('eventa:event:phone:line-received')
export const phoneLineClosed = defineEventa<{ line: string }>('eventa:event:phone:line-closed')
