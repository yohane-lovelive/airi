import type { PhoneCharacterSource } from '../../shared/eventa/phone'
import type { PhoneRegistration } from '../../shared/phone'

/** The server does not know this phone, or the owner removed it. */
export class UnregisteredPhoneError extends Error {
  constructor() {
    super('This phone is not registered.')
    this.name = 'UnregisteredPhoneError'
  }
}

/** The parts of the User-Agent Client Hints that TypeScript does not know yet. Only Chromium has them. */
interface UserAgentData {
  getHighEntropyValues: (hints: ['model', 'platform']) => Promise<{ model?: string, platform?: string }>
}

/** A name that tells the owner which phone this is, for example `Android Pixel 9`. */
async function readPhoneName(): Promise<string> {
  const { userAgentData } = navigator as Navigator & { userAgentData?: UserAgentData }
  const { model, platform } = await userAgentData?.getHighEntropyValues(['model', 'platform']) ?? {}
  return [platform, model].filter(Boolean).join(' ').slice(0, 60)
}

/** Registers this phone with the code of the QR code. The server answers with a cookie that scripts cannot read. */
export async function registerPhone(code: string): Promise<void> {
  const body: PhoneRegistration = { code, name: await readPhoneName() }
  const response = await fetch('/api/devices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (response.status === 403)
    throw new UnregisteredPhoneError()
  if (!response.ok)
    throw new Error(`AIRI answered with ${response.status}.`)
}

export async function fetchCharacter(): Promise<PhoneCharacterSource> {
  const response = await fetch('/api/character')
  if (response.status === 401)
    throw new UnregisteredPhoneError()
  if (!response.ok)
    throw new Error(`AIRI answered with ${response.status}.`)
  return await response.json() as PhoneCharacterSource
}

export function modelAddress(id: string): string {
  return `/api/character/models/${encodeURIComponent(id)}`
}
