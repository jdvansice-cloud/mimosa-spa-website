import { describe, it, expect } from 'vitest'
import crypto from 'crypto'
import { verifySvixSignature } from './svix'

const key = Buffer.from('a-known-test-key-of-some-length')
const secret = `whsec_${key.toString('base64')}`
const sign = (id: string, ts: string, body: string) =>
  crypto.createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')

const NOW = 1_800_000_000
const base = { id: 'msg_1', timestamp: String(NOW), body: '{"a":1}', secret, nowSeconds: NOW }

describe('verifySvixSignature', () => {
  it('accepts a correct signature', () => {
    expect(verifySvixSignature({ ...base, signatureHeader: `v1,${sign('msg_1', base.timestamp, base.body)}` })).toBe(true)
  })
  it('accepts when any of several entries matches', () => {
    const header = `v1,${Buffer.from('nope').toString('base64')} v1,${sign('msg_1', base.timestamp, base.body)}`
    expect(verifySvixSignature({ ...base, signatureHeader: header })).toBe(true)
  })
  it('rejects an altered body', () => {
    const sig = sign('msg_1', base.timestamp, base.body)
    expect(verifySvixSignature({ ...base, body: '{"a":2}', signatureHeader: `v1,${sig}` })).toBe(false)
  })
  it('rejects a timestamp 301 s old or 301 s ahead, accepts 300 s', () => {
    for (const [offset, ok] of [[-301, false], [301, false], [-300, true]] as const) {
      const ts = String(NOW + offset)
      expect(verifySvixSignature({ ...base, timestamp: ts, signatureHeader: `v1,${sign('msg_1', ts, base.body)}` })).toBe(ok)
    }
  })
  it('never throws on junk (wrong length, empty, bad timestamp, bad secret)', () => {
    expect(verifySvixSignature({ ...base, signatureHeader: 'v1,abc' })).toBe(false)
    expect(verifySvixSignature({ ...base, signatureHeader: '' })).toBe(false)
    expect(verifySvixSignature({ ...base, timestamp: 'x', signatureHeader: 'v1,abc' })).toBe(false)
    expect(verifySvixSignature({ ...base, secret: '', signatureHeader: 'v1,abc' })).toBe(false)
  })
})
