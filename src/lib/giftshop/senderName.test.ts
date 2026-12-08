import { describe, it, expect } from 'vitest'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { withoutColumns } from '@/lib/testing/missingColumn'
import { cleanSenderName, cutCodePoints, senderNameAvailable, shownSender } from './senderName'

describe('cleanSenderName', () => {
  it('trims and collapses the white space inside', () => {
    expect(cleanSenderName('  Ana \n  María\tPérez ')).toBe('Ana María Pérez')
  })
  it('cuts to 80 characters', () => {
    expect(cleanSenderName('a'.repeat(200))).toBe('a'.repeat(80))
  })
  it('cuts on whole characters: an emoji at the limit stays whole, one past it goes whole', () => {
    expect(cleanSenderName('a'.repeat(79) + '😀')).toBe('a'.repeat(79) + '😀')
    const cut = cleanSenderName('a'.repeat(80) + '😀')
    expect(cut).toBe('a'.repeat(80))
    expect(cut!.isWellFormed()).toBe(true)
  })
  it('is null when empty, blank or not text', () => {
    for (const v of ['', '   \n', undefined, null, 5, {}, ['Ana']]) expect(cleanSenderName(v)).toBeNull()
  })
})

describe('cutCodePoints', () => {
  it('never leaves half of a character', () => {
    expect(cutCodePoints('ab😀cd', 3)).toBe('ab😀')
    expect(cutCodePoints('ab😀cd', 2)).toBe('ab')
    expect(cutCodePoints('short', 300)).toBe('short')
  })
})

describe('shownSender', () => {
  it('prefers the sender name, then the buyer name, then the buyer email', () => {
    expect(shownSender({ from_name: 'Ana', buyer_name: 'Juan', buyer_email: 'j@x.co' })).toBe('Ana')
    expect(shownSender({ from_name: null, buyer_name: 'Juan', buyer_email: 'j@x.co' })).toBe('Juan')
    expect(shownSender({ from_name: '', buyer_name: null, buyer_email: 'j@x.co' })).toBe('j@x.co')
    expect(shownSender({ buyer_name: '  ', buyer_email: null })).toBe('')
    expect(shownSender({})).toBe('')
  })
})

describe('senderNameAvailable', () => {
  it('is true when the column can be read', async () => {
    expect(await senderNameAvailable(fakeSupabase({ gc_orders: [] }))).toBe(true)
  })
  it('is false when the column does not exist (migration not run)', async () => {
    const asked: string[] = []
    const client = withoutColumns(fakeSupabase({ gc_orders: [] }), 'gc_orders', ['from_name'], asked)
    expect(await senderNameAvailable(client)).toBe(false)
    expect(asked).toEqual(['from_name'])
  })
  it('is false when the read fails for any other reason', async () => {
    const down = fakeSupabase({ gc_orders: [] }, { readFails: () => true })
    expect(await senderNameAvailable(down)).toBe(false)
  })
  it('is false, and does not throw, when the client throws', async () => {
    const broken = { from: () => { throw new TypeError('fetch failed') } } as never
    expect(await senderNameAvailable(broken)).toBe(false)
  })
})
