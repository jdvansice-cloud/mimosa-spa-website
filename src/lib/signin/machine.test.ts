import { describe, it, expect } from 'vitest'
import {
  signInReducer,
  toSelectedClient,
  sameFirstName,
  withoutRepeatedCountryCode,
  type ClientOption,
  type SelectedClient,
  type SignInState,
} from './machine'

const PHONE = '50766124546'
const EMAIL = 'ana@example.com'

const option = (Id: number, name: string, over: Partial<ClientOption> = {}): ClientOption => ({
  Id,
  FirstName: name.split(' ')[0],
  LastName: name.split(' ').slice(1).join(' '),
  displayName: name,
  Email: EMAIL,
  MobilePhone: PHONE,
  ...over,
})
const anaOption = option(101, 'Ana Pérez')
const luisOption = option(102, 'Luis Pérez', { Email: null })
const ana: SelectedClient = { clientId: 101, clientName: 'Ana Pérez', email: EMAIL, phone: PHONE }

const phone: SignInState = { at: 'phone' }
const email: SignInState = { at: 'email' }

describe('signInReducer, WhatsApp first', () => {
  it('sends the code by WhatsApp to the one client on the phone, with no choice of channel', () => {
    expect(signInReducer(phone, { type: 'LOOKED_UP', clients: [anaOption], credential: PHONE })).toEqual({
      at: 'code',
      via: 'whatsapp',
      client: ana,
    })
  })

  it('asks which client when the phone has several, then sends the code by WhatsApp', () => {
    const choosing = signInReducer(phone, { type: 'LOOKED_UP', clients: [anaOption, luisOption], credential: PHONE })
    expect(choosing).toEqual({ at: 'choose-client', clients: [anaOption, luisOption], via: 'whatsapp' })

    const luis = toSelectedClient(luisOption)
    expect(signInReducer(choosing, { type: 'CLIENT_CHOSEN', client: luis })).toEqual({
      at: 'code',
      via: 'whatsapp',
      client: luis,
    })
  })

  it('asks for the details of a phone nobody has, keeping the phone', () => {
    expect(signInReducer(phone, { type: 'LOOKED_UP', clients: [], credential: PHONE })).toEqual({
      at: 'register',
      via: 'whatsapp',
      phone: PHONE,
    })
  })
})

describe('signInReducer, email as the other option', () => {
  it('goes to the email screen and back', () => {
    expect(signInReducer(phone, { type: 'USE_EMAIL' })).toEqual(email)
    expect(signInReducer(email, { type: 'USE_WHATSAPP' })).toEqual(phone)
  })

  it('sends the code by email to the one client on the email', () => {
    expect(signInReducer(email, { type: 'LOOKED_UP', clients: [anaOption], credential: EMAIL })).toEqual({
      at: 'code',
      via: 'email',
      client: ana,
    })
  })

  it('asks for the details of an email nobody has, keeping the email', () => {
    expect(signInReducer(email, { type: 'LOOKED_UP', clients: [], credential: EMAIL })).toEqual({
      at: 'register',
      via: 'email',
      email: EMAIL,
    })
  })

  it('asks which client by email too, and the code then goes by email', () => {
    const choosing = signInReducer(email, { type: 'LOOKED_UP', clients: [anaOption, luisOption], credential: EMAIL })
    expect(choosing).toMatchObject({ at: 'choose-client', via: 'email' })
    expect(signInReducer(choosing, { type: 'CLIENT_CHOSEN', client: ana })).toEqual({ at: 'code', via: 'email', client: ana })
  })
})

describe('signInReducer, registering', () => {
  const registering = (via: 'whatsapp' | 'email'): SignInState =>
    via === 'whatsapp' ? { at: 'register', via, phone: PHONE } : { at: 'register', via, email: EMAIL }

  it('sends the code by the same channel when the account is new or carries the typed name', () => {
    expect(signInReducer(registering('whatsapp'), { type: 'REGISTERED', client: ana })).toEqual({
      at: 'code',
      via: 'whatsapp',
      client: ana,
    })
    expect(signInReducer(registering('email'), { type: 'REGISTERED', client: ana })).toEqual({
      at: 'code',
      via: 'email',
      client: ana,
    })
  })

  // Real case: someone typed "Josue Chavez" and the email belonged to another
  // client's account. Nothing is sent until they say whose account it is.
  it("stops to confirm who they are when the account found carries another person's name", () => {
    expect(
      signInReducer(registering('whatsapp'), { type: 'REGISTERED', client: ana, existingOtherName: 'Josue Chavez' })
    ).toEqual({ at: 'confirm-identity', via: 'whatsapp', client: ana, typedName: 'Josue Chavez' })
  })

  // An existing client is offered only the addresses on its record
  // (channelsAfterRegistration): one with no email gets the code by WhatsApp.
  // A landline (507 + 7 digits) cannot take the WhatsApp code: the email
  // given with it is the only way in.
  it('sends the code by email when the phone cannot take WhatsApp', () => {
    const landline = { ...ana, phone: '5072701234' }
    expect(signInReducer(registering('whatsapp'), { type: 'REGISTERED', client: landline })).toEqual({
      at: 'code',
      via: 'email',
      client: landline,
    })
  })

  it('sends the code by the other channel when the client has no address for the one asked', () => {
    const noEmail = { ...ana, email: null }
    expect(signInReducer(registering('email'), { type: 'REGISTERED', client: noEmail })).toEqual({
      at: 'code',
      via: 'whatsapp',
      client: noEmail,
    })
  })
})

describe('signInReducer, the name-mismatch confirmation', () => {
  const confirming: SignInState = { at: 'confirm-identity', via: 'email', client: ana, typedName: 'Josue Chavez' }

  it('"continue as them, unchanged" sends the code for that account by the same channel', () => {
    expect(signInReducer(confirming, { type: 'CLIENT_CHOSEN', client: ana })).toEqual({ at: 'code', via: 'email', client: ana })
  })

  it('"it is my account" starts the double check with the email', () => {
    const claimed = { ...ana, email: 'josue@example.com', phone: '50769998888' }
    expect(signInReducer(confirming, { type: 'CLAIM_STARTED', client: claimed })).toEqual({
      at: 'claim-code',
      stage: 'email',
      client: claimed,
    })
  })
})

describe('signInReducer, the double check of a claimed account', () => {
  it('moves from the email code to the WhatsApp code', () => {
    expect(signInReducer({ at: 'claim-code', stage: 'email', client: ana }, { type: 'CLAIM_EMAIL_OK' })).toEqual({
      at: 'claim-code',
      stage: 'whatsapp',
      client: ana,
    })
  })

  it('is done only after the WhatsApp code', () => {
    const emailStage: SignInState = { at: 'claim-code', stage: 'email', client: ana }
    expect(signInReducer(emailStage, { type: 'CODE_OK', clientId: 101 })).toBe(emailStage)
    expect(signInReducer({ at: 'claim-code', stage: 'whatsapp', client: ana }, { type: 'CODE_OK', clientId: 101 })).toEqual({
      at: 'done',
      clientId: 101,
    })
  })
})

describe('signInReducer, the code', () => {
  it('is done with the client the server answered', () => {
    expect(signInReducer({ at: 'code', via: 'whatsapp', client: ana }, { type: 'CODE_OK', clientId: 101 })).toEqual({
      at: 'done',
      clientId: 101,
    })
  })

  // Hosts show "Reservando como {name}": a number linked to a relative's
  // record signs in as the relative, and the screen must say so.
  it('keeps the name the server answered with the client', () => {
    expect(
      signInReducer({ at: 'code', via: 'whatsapp', client: ana }, { type: 'CODE_OK', clientId: 101, clientName: 'Ana Pérez' })
    ).toEqual({ at: 'done', clientId: 101, clientName: 'Ana Pérez' })
  })

  it('can change to the other channel from the code screen', () => {
    expect(signInReducer({ at: 'code', via: 'whatsapp', client: ana }, { type: 'USE_EMAIL' })).toEqual(email)
    expect(signInReducer({ at: 'code', via: 'email', client: ana }, { type: 'USE_WHATSAPP' })).toEqual(phone)
  })
})

describe('signInReducer, events out of place', () => {
  it('leaves the state alone', () => {
    expect(signInReducer(phone, { type: 'CODE_OK', clientId: 101 })).toBe(phone)
    expect(signInReducer(phone, { type: 'CLIENT_CHOSEN', client: ana })).toBe(phone)
    expect(signInReducer(phone, { type: 'REGISTERED', client: ana })).toBe(phone)
    expect(signInReducer(phone, { type: 'CLAIM_EMAIL_OK' })).toBe(phone)
    const code: SignInState = { at: 'code', via: 'whatsapp', client: ana }
    expect(signInReducer(code, { type: 'LOOKED_UP', clients: [] })).toBe(code)
  })

  it('never leaves done', () => {
    const done: SignInState = { at: 'done', clientId: 101 }
    expect(signInReducer(done, { type: 'USE_EMAIL' })).toBe(done)
    expect(signInReducer(done, { type: 'USE_WHATSAPP' })).toBe(done)
  })
})

describe('toSelectedClient', () => {
  it('names the client by the lookup display name, else first and last name', () => {
    expect(toSelectedClient(anaOption)).toEqual(ana)
    expect(toSelectedClient({ ...anaOption, displayName: '' })).toEqual(ana)
  })
})

describe('sameFirstName', () => {
  it('compares first names without case, accents or extra spaces', () => {
    expect(sameFirstName('Josué  Chávez', 'josue chavez')).toBe(true)
    expect(sameFirstName('Ana Pérez', 'Ana María López')).toBe(true)
    expect(sameFirstName('Ana Pérez', 'Josue Chavez')).toBe(false)
  })
})

describe('withoutRepeatedCountryCode', () => {
  it('leaves a number with its country code once as it is', () => {
    expect(withoutRepeatedCountryCode('50766124546')).toBe('50766124546')
    expect(withoutRepeatedCountryCode('12125551234')).toBe('12125551234')
    expect(withoutRepeatedCountryCode('')).toBe('')
  })

  // The country is chosen in its own box; someone who also types it before the
  // number would otherwise be looked up, and registered, under 507507….
  it('drops the country code typed again before the number', () => {
    expect(withoutRepeatedCountryCode('50750766124546')).toBe('50766124546')
    expect(withoutRepeatedCountryCode('112125551234')).toBe('12125551234')
  })

  it('keeps a short local number that only starts like the code', () => {
    expect(withoutRepeatedCountryCode('5075071234')).toBe('5075071234')
  })
})
