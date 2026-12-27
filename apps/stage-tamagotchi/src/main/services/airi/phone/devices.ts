import type { InferOutput } from 'valibot'

import type { PhoneDevice } from '../../../../shared/eventa/phone'

import { Buffer } from 'node:buffer'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'

import { minutesToMilliseconds } from 'date-fns'
import { number, object, string } from 'valibot'

/** A phone in the settings file. The file holds only the hash of the secret, so a copy of it opens nothing. */
export const storedDeviceSchema = object({
  id: string(),
  name: string(),
  secretHash: string(),
  registeredAt: number(),
  seenAt: number(),
})
export type StoredDevice = InferOutput<typeof storedDeviceSchema>

const pairingLifetimeMs = minutesToMilliseconds(5)
/** A phone sends many requests. The settings show the last use to the minute, so one write per minute is enough. */
const seenStepMs = minutesToMilliseconds(1)

function newSecret() {
  return randomBytes(32).toString('base64url')
}

function hashOf(secret: string) {
  return createHash('sha256').update(secret).digest()
}

/**
 * The phones that can use AIRI.
 *
 * The owner shows a code on the PC, and one phone trades it for a credential of its own. Every request needs a
 * credential, and the owner can take it away from each phone alone.
 */
export class PhoneDevices {
  private pairing?: { hash: Buffer, expiresAt: number }

  constructor(private readonly store: { load: () => StoredDevice[], save: (devices: StoredDevice[]) => void }) {}

  /** Makes a code for one phone. The code before it stops working. */
  startPairing(): { code: string, expiresAt: number } {
    const code = newSecret()
    const expiresAt = Date.now() + pairingLifetimeMs
    this.pairing = { hash: hashOf(code), expiresAt }
    return { code, expiresAt }
  }

  /**
   * Trades a code for the credential of a new phone. Returns `undefined` for a wrong, old, or used code.
   *
   * `previous` is the credential that the phone has already. The new one replaces it, so each phone is in the list once.
   */
  register(code: string, name: string, previous?: string): string | undefined {
    const { pairing } = this
    if (!pairing || Date.now() >= pairing.expiresAt || !timingSafeEqual(pairing.hash, hashOf(code)))
      return undefined
    this.pairing = undefined
    const secret = newSecret()
    const now = Date.now()
    const device: StoredDevice = { id: randomUUID(), name: name || 'Phone', secretHash: hashOf(secret).toString('hex'), registeredAt: now, seenAt: now }
    const replaced = previous === undefined ? undefined : this.find(previous)
    this.store.save([...this.store.load().filter(candidate => candidate.id !== replaced?.id), device])
    return `${device.id}.${secret}`
  }

  /** The id of the registered phone that sent a request, or `undefined` for any other device. It notes the time of the use. */
  identify(credential: string): string | undefined {
    const device = this.find(credential)
    if (!device)
      return undefined
    const now = Date.now()
    if (now - device.seenAt >= seenStepMs)
      this.store.save(this.store.load().map(candidate => candidate.id === device.id ? { ...device, seenAt: now } : candidate))
    return device.id
  }

  private find(credential: string): StoredDevice | undefined {
    const [id, secret] = credential.split('.')
    const device = this.store.load().find(candidate => candidate.id === id)
    return device && secret && timingSafeEqual(Buffer.from(device.secretHash, 'hex'), hashOf(secret)) ? device : undefined
  }

  remove(id: string): void {
    this.store.save(this.store.load().filter(device => device.id !== id))
  }

  list(): PhoneDevice[] {
    return this.store.load().map(({ id, name, registeredAt, seenAt }) => ({ id, name, registeredAt, seenAt }))
  }
}
