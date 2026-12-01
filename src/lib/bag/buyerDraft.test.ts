import { describe, it, expect } from 'vitest'
import { BUYER_DRAFT_KEY, parseBuyerDraft, readBuyerDraft, writeBuyerDraft, clearBuyerDraft } from './buyerDraft'

function fakeStorage() {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  }
}

describe('buyer draft', () => {
  it('round-trips what the buyer typed', () => {
    const s = fakeStorage()
    writeBuyerDraft({ name: 'Ana Pérez', email: 'ana@example.com', phone: '50761234567', marketingOptIn: true }, s)
    expect(s.m.has(BUYER_DRAFT_KEY)).toBe(true)
    expect(readBuyerDraft(s)).toEqual({ name: 'Ana Pérez', email: 'ana@example.com', phone: '50761234567', marketingOptIn: true })
  })
  it('clears on demand', () => {
    const s = fakeStorage()
    writeBuyerDraft({ name: 'Ana', email: '', phone: '', marketingOptIn: false }, s)
    clearBuyerDraft(s)
    expect(readBuyerDraft(s)).toBeNull()
  })
  it('ignores malformed, empty and wrong-typed drafts', () => {
    expect(parseBuyerDraft(null)).toBeNull()
    expect(parseBuyerDraft('not json')).toBeNull()
    expect(parseBuyerDraft('"a string"')).toBeNull()
    expect(parseBuyerDraft(JSON.stringify({ name: '', email: '', phone: '', marketingOptIn: false }))).toBeNull()
    expect(parseBuyerDraft(JSON.stringify({ name: 42, email: ['x'], phone: null, marketingOptIn: 'yes' }))).toBeNull()
  })
  it('caps lengths and keeps phone digits only', () => {
    const d = parseBuyerDraft(JSON.stringify({ name: 'x'.repeat(500), email: 'e'.repeat(500), phone: '+507 6123-4567', marketingOptIn: false }))
    expect(d?.name.length).toBe(120)
    expect(d?.email.length).toBe(160)
    expect(d?.phone).toBe('50761234567')
  })
  it('survives a storage that throws', () => {
    const boom = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') }, removeItem: () => { throw new Error('blocked') } }
    expect(readBuyerDraft(boom)).toBeNull()
    expect(() => writeBuyerDraft({ name: 'A', email: '', phone: '', marketingOptIn: false }, boom)).not.toThrow()
    expect(() => clearBuyerDraft(boom)).not.toThrow()
  })
})
