// The sign-in's screens and how one leads to the next: WhatsApp first, email
// as the other option, a new client registered on the way.
//
// Pure: SignIn.tsx makes the calls and feeds their answers in as events. A
// code is sent for a client found first (by the lookup, the list or the
// registration): the server stores it under that client and, once the code is
// right, links the account only if Mindbody proves the phone or the email
// (lib/portal/clientLink.ts). Choosing a client here only says which record
// the server proves against; it links nothing.

import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

export type SignInVia = 'whatsapp' | 'email'

/** A client as POST /api/portal/auth/lookup answers it. */
export interface ClientOption {
  Id: number
  FirstName: string
  LastName: string
  displayName: string
  Email: string | null
  MobilePhone: string | null
}

/** The client a code is sent for, and where it can be sent. */
export interface SelectedClient {
  clientId: number
  clientName: string
  email: string | null
  phone: string | null
}

export type SignInState =
  | { at: 'phone' }
  | { at: 'email' }
  | { at: 'choose-client'; clients: ClientOption[]; via: SignInVia }
  | { at: 'code'; via: SignInVia; client: SelectedClient }
  | { at: 'register'; via: SignInVia; phone?: string; email?: string }
  /** `via`: the channel the code goes by if they carry on as that account. */
  | { at: 'confirm-identity'; via: SignInVia; client: SelectedClient; typedName: string }
  /** The double check of a claimed account: a code to the typed email, then one to the typed WhatsApp. */
  | { at: 'claim-code'; stage: 'email' | 'whatsapp'; client: SelectedClient }
  /** `clientName`: as the server answered it, for hosts that show who is booking. */
  | { at: 'done'; clientId: number; clientName?: string }

export type SignInEvent =
  | { type: 'USE_EMAIL' }
  | { type: 'USE_WHATSAPP' }
  /** `credential`: the phone or the email looked up, kept for the registration. */
  | { type: 'LOOKED_UP'; clients: ClientOption[]; credential?: string }
  | { type: 'CLIENT_CHOSEN'; client: SelectedClient }
  /**
   * `existingOtherName`: given when the registration found an existing account
   * whose first name is not the one typed; it holds the typed name, which the
   * confirmation names beside the account's own (`client.clientName`).
   */
  | { type: 'REGISTERED'; client: SelectedClient; existingOtherName?: string }
  /** "Es mi cuenta": `client` is the account with the typed email and phone, which both get a code. */
  | { type: 'CLAIM_STARTED'; client: SelectedClient }
  /** `clientId`, `clientName`: the client the server linked, not the one asked for. */
  | { type: 'CODE_OK'; clientId: number; clientName?: string }
  | { type: 'CLAIM_EMAIL_OK' }

export function toSelectedClient(c: ClientOption): SelectedClient {
  return {
    clientId: c.Id,
    clientName: c.displayName || `${c.FirstName} ${c.LastName}`.trim(),
    email: c.Email,
    phone: c.MobilePhone,
  }
}

/**
 * The code goes by the channel asked for, or by the other one when the client
 * has no address for it (an existing client is offered only the addresses on
 * its record: lib/portal/signInChannels.ts) or a phone the WhatsApp sender
 * refuses (a landline).
 */
function codeState(via: SignInVia, client: SelectedClient): SignInState {
  const reachable = (v: SignInVia) =>
    v === 'whatsapp' ? Boolean(client.phone) && isSendableWhatsAppNumber(client.phone) : Boolean(client.email)
  const other: SignInVia = via === 'whatsapp' ? 'email' : 'whatsapp'
  return { at: 'code', via: reachable(via) || !reachable(other) ? via : other, client }
}

export function signInReducer(s: SignInState, e: SignInEvent): SignInState {
  if (s.at === 'done') return s
  switch (e.type) {
    case 'USE_EMAIL':
      return { at: 'email' }
    case 'USE_WHATSAPP':
      return { at: 'phone' }
    case 'LOOKED_UP': {
      if (s.at !== 'phone' && s.at !== 'email') return s
      const via: SignInVia = s.at === 'phone' ? 'whatsapp' : 'email'
      if (e.clients.length === 0) {
        if (!e.credential) return { at: 'register', via }
        return via === 'whatsapp'
          ? { at: 'register', via, phone: e.credential }
          : { at: 'register', via, email: e.credential }
      }
      if (e.clients.length === 1) return codeState(via, toSelectedClient(e.clients[0]))
      return { at: 'choose-client', clients: e.clients, via }
    }
    case 'CLIENT_CHOSEN':
      if (s.at !== 'choose-client' && s.at !== 'confirm-identity') return s
      return codeState(s.via, e.client)
    case 'REGISTERED':
      if (s.at !== 'register') return s
      if (e.existingOtherName) {
        return { at: 'confirm-identity', via: s.via, client: e.client, typedName: e.existingOtherName }
      }
      return codeState(s.via, e.client)
    case 'CLAIM_STARTED':
      if (s.at !== 'confirm-identity') return s
      return { at: 'claim-code', stage: 'email', client: e.client }
    case 'CLAIM_EMAIL_OK':
      if (s.at !== 'claim-code' || s.stage !== 'email') return s
      return { ...s, stage: 'whatsapp' }
    case 'CODE_OK':
      if (s.at === 'code' || (s.at === 'claim-code' && s.stage === 'whatsapp')) {
        return { at: 'done', clientId: e.clientId, ...(e.clientName ? { clientName: e.clientName } : {}) }
      }
      return s
  }
}

/**
 * Whether two names start with the same first name, ignoring case, accents and
 * spaces: the test the registration uses to decide that the account it found
 * is someone else's (real case: "Josue Chavez" typed, another client's email).
 */
export function sameFirstName(a: string, b: string): boolean {
  const first = (s: string) =>
    s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().split(' ')[0]
  return first(a) === first(b)
}

/** The country codes PhoneInput offers (src/components/shared/PhoneInput.tsx). */
const COUNTRY_CODES = ['507', '1', '52', '57', '506', '593', '51', '58', '34']

/**
 * A number from PhoneInput (country code + number, digits only) without the
 * country code typed a second time in the number box: "507 6612 4546" typed
 * under +507 is 50766124546, not 50750766124546. As the booking widget does,
 * only a number longer than 9 digits after the code counts as carrying it.
 */
export function withoutRepeatedCountryCode(value: string): string {
  const digits = value.replace(/\D/g, '')
  const longestFirst = [...COUNTRY_CODES].sort((a, b) => b.length - a.length)
  for (const code of longestFirst) {
    if (digits.startsWith(code + code) && digits.length - code.length > 9) return digits.slice(code.length)
  }
  return digits
}
