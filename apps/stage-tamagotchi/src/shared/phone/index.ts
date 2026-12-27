import type { InferOutput } from 'valibot'

import { maxLength, object, pipe, string, trim } from 'valibot'

/** The page for phones in the build output. */
export const PHONE_PAGE = 'phone.html'

/** The part after `#` in the address of the QR code. A browser never sends it to a server, so no log holds the code. */
export const PHONE_REGISTER_HASH = '#register='

/** What a phone sends to register itself. */
export const phoneRegistrationSchema = object({
  code: pipe(string(), maxLength(200)),
  name: pipe(string(), trim(), maxLength(60)),
})
export type PhoneRegistration = InferOutput<typeof phoneRegistrationSchema>

export interface PhoneCharacterModel {
  id: string
  name: string
  format: string
}
