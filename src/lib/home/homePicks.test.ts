import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { parseHomePicks } from './homePicks'

const HOST = 'https://abc.supabase.co'

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', HOST))
afterEach(() => vi.unstubAllEnvs())

describe('parseHomePicks', () => {
  it('keeps valid picks in order', () => {
    const r = parseHomePicks({ picks: [{ id: 5, imageUrl: null }, { id: 2, imageUrl: `${HOST}/storage/v1/object/public/images/a.jpg` }] })
    expect(r).toEqual({ ok: true, picks: [{ id: 5, imageUrl: null }, { id: 2, imageUrl: `${HOST}/storage/v1/object/public/images/a.jpg` }] })
  })
  it('accepts an empty list and a missing imageUrl', () => {
    expect(parseHomePicks({ picks: [] })).toEqual({ ok: true, picks: [] })
    expect(parseHomePicks({ picks: [{ id: 1 }] })).toEqual({ ok: true, picks: [{ id: 1, imageUrl: null }] })
  })
  it('refuses more than 6', () => {
    const picks = [1, 2, 3, 4, 5, 6, 7].map(id => ({ id, imageUrl: null }))
    expect(parseHomePicks({ picks }).ok).toBe(false)
  })
  it('refuses a repeated id', () => {
    expect(parseHomePicks({ picks: [{ id: 1, imageUrl: null }, { id: 1, imageUrl: null }] }).ok).toBe(false)
  })
  it('refuses bad ids and bodies', () => {
    expect(parseHomePicks({ picks: [{ id: 0 }] }).ok).toBe(false)
    expect(parseHomePicks({ picks: [{ id: 1.5 }] }).ok).toBe(false)
    expect(parseHomePicks({ picks: [{ id: '3' }] }).ok).toBe(false)
    expect(parseHomePicks({ picks: 'x' }).ok).toBe(false)
    expect(parseHomePicks(null).ok).toBe(false)
  })
  it('refuses a photo on another host or over http', () => {
    expect(parseHomePicks({ picks: [{ id: 1, imageUrl: 'https://evil.example/a.jpg' }] }).ok).toBe(false)
    expect(parseHomePicks({ picks: [{ id: 1, imageUrl: 'http://abc.supabase.co/a.jpg' }] }).ok).toBe(false)
    expect(parseHomePicks({ picks: [{ id: 1, imageUrl: 'not a url' }] }).ok).toBe(false)
  })
})
