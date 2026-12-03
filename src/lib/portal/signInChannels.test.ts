import { describe, it, expect } from 'vitest'
import { channelsAfterRegistration } from './signInChannels'

const typed = { email: 'typed@example.com', phone: '50769998888' }

describe('channelsAfterRegistration', () => {
  it('offers a client just created the email and the phone they typed', () => {
    const found = { client: { Email: 'typed@example.com', MobilePhone: '50769998888' } }

    expect(channelsAfterRegistration(found, typed)).toEqual({ email: 'typed@example.com', phone: '50769998888' })
  })

  it('falls back to what was typed when Mindbody answers a new client without them', () => {
    expect(channelsAfterRegistration({ client: {} }, typed)).toEqual(typed)
  })

  // A code sent to a typed address proves nothing about a client that already
  // existed: only an address Mindbody already has can link it.
  it("offers an existing client the email and the phone on its record, not the typed ones", () => {
    const found = { existingClient: true, client: { Email: 'ana@example.com', MobilePhone: '50766124546' } }

    expect(channelsAfterRegistration(found, typed)).toEqual({ email: 'ana@example.com', phone: '50766124546' })
  })

  it('offers no email code for an existing client that has no email on record', () => {
    const found = { existingClient: true, client: { Email: null, MobilePhone: '50766124546' } }

    expect(channelsAfterRegistration(found, typed)).toEqual({ email: null, phone: '50766124546' })
  })

  // The typed phone may be the record's home phone, which the answer does not carry.
  it('offers the typed phone for an existing client with no mobile phone on record', () => {
    const found = { existingClient: true, client: { Email: 'ana@example.com', MobilePhone: '' } }

    expect(channelsAfterRegistration(found, typed)).toEqual({ email: 'ana@example.com', phone: '50769998888' })
  })
})
