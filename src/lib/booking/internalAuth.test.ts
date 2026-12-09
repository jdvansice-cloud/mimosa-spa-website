import { describe, it, expect, afterEach, vi } from 'vitest'
import { internalAuthHeaders, isInternalRequest } from './internalAuth'

// The credential the site's own server sends when it books for a client it has
// already checked (a paid order), and the check the booking route makes of it.

const request = (headers: Record<string, string> = {}) =>
  new Request('https://mimosa.example/api/mindbody/book', { method: 'POST', headers })

afterEach(() => vi.unstubAllEnvs())

describe('isInternalRequest', () => {
  it('takes a call that carries the secret', () => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    expect(isInternalRequest(request({ Authorization: 'Bearer s3cret' }))).toBe(true)
  })

  it('refuses a wrong secret', () => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    expect(isInternalRequest(request({ Authorization: 'Bearer s3cre' }))).toBe(false)
    expect(isInternalRequest(request({ Authorization: 'Bearer s3cret2' }))).toBe(false)
    expect(isInternalRequest(request({ Authorization: 's3cret' }))).toBe(false)
  })

  it('refuses a call with no credential', () => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    expect(isInternalRequest(request())).toBe(false)
  })

  it('refuses everything when the secret is not set, even "Bearer undefined"', () => {
    vi.stubEnv('CRON_SECRET', undefined)
    expect(isInternalRequest(request({ Authorization: 'Bearer undefined' }))).toBe(false)
    expect(isInternalRequest(request({ Authorization: 'Bearer ' }))).toBe(false)
  })

  it('refuses everything when the secret is empty', () => {
    vi.stubEnv('CRON_SECRET', '')
    expect(isInternalRequest(request({ Authorization: 'Bearer ' }))).toBe(false)
    expect(isInternalRequest(request({ Authorization: 'Bearer' }))).toBe(false)
  })
})

describe('internalAuthHeaders', () => {
  it('is the secret as a bearer token, which the check takes', () => {
    vi.stubEnv('CRON_SECRET', 's3cret')
    expect(internalAuthHeaders()).toEqual({ Authorization: 'Bearer s3cret' })
    expect(isInternalRequest(request(internalAuthHeaders()))).toBe(true)
  })

  it('is nothing when the secret is not set', () => {
    vi.stubEnv('CRON_SECRET', undefined)
    expect(internalAuthHeaders()).toEqual({})
  })
})
