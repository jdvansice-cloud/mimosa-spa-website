import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadGiftPictureCard, pictureSourceForCard, type PictureCard } from './giftPictureCard'

const card = (over: Partial<PictureCard> = {}): PictureCard => ({
  recipient_name: 'Ana',
  buyer_name: 'Beto',
  amount_cents: 5000,
  gift_treatment_names: null,
  print_amount: true,
  message: 'Feliz cumple',
  serial: 'MO000023',
  mindbody_barcode_id: null,
  expires_at: '2027-06-30',
  ...over,
})

describe('pictureSourceForCard', () => {
  it('uses the serial until Mindbody has a barcode, then the barcode', () => {
    expect(pictureSourceForCard(card(), null).code).toBe('MO000023')
    expect(pictureSourceForCard(card({ mindbody_barcode_id: '136652' }), null).code).toBe('136652')
  })

  it('names the order sender over the buyer, and the buyer when there is none', () => {
    expect(pictureSourceForCard(card(), { from_name: 'Carmen y Carla' }).senderName).toBe('Carmen y Carla')
    expect(pictureSourceForCard(card(), { from_name: null }).senderName).toBe('Beto')
    expect(pictureSourceForCard(card(), { from_name: '  ' }).senderName).toBe('Beto')
    expect(pictureSourceForCard(card(), null).senderName).toBe('Beto')
  })
  it('a certificate names only a typed sender: with none, nobody', () => {
    const cert = card({ gift_treatment_names: ['Masaje'], print_amount: false })
    expect(pictureSourceForCard(cert, { from_name: 'Carmen y Carla' }).senderName).toBe('Carmen y Carla')
    expect(pictureSourceForCard(cert, { from_name: null }).senderName).toBe('')
    expect(pictureSourceForCard(cert, null).senderName).toBe('')
  })
})

// A minimal stand-in for the two reads the loader makes.
function fakeClient(opts: { card: Record<string, unknown> | null; cardError?: { code: string } | null; order?: { data: unknown; error: { code: string } | null } }) {
  const chain = (result: unknown) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order', 'limit']) q[m] = () => q
    q.single = async () => result
    q.maybeSingle = async () => result
    return q
  }
  return {
    from: (table: string) =>
      table === 'gift_cards'
        ? chain({ data: opts.card, error: opts.cardError ?? null })
        : chain(opts.order ?? { data: null, error: null }),
  } as unknown as SupabaseClient
}

const row = (over: Record<string, unknown> = {}) => ({ id: 'c1', ...card(), voided_at: null, ...over })

describe('loadGiftPictureCard', () => {
  it('is null for an unknown token', async () => {
    expect(await loadGiftPictureCard(fakeClient({ card: null }), 'abcdefgh')).toBeNull()
  })

  it('is null for a voided card', async () => {
    expect(await loadGiftPictureCard(fakeClient({ card: row({ voided_at: '2026-12-01T00:00:00Z' }) }), 'abcdefgh')).toBeNull()
  })

  it('throws when the card cannot be read, rather than answering "no card"', async () => {
    await expect(loadGiftPictureCard(fakeClient({ card: null, cardError: { code: '57014' } }), 'abcdefgh')).rejects.toThrow()
  })

  it('throws when the order cannot be read for a reason other than a missing column', async () => {
    await expect(
      loadGiftPictureCard(fakeClient({ card: row(), order: { data: null, error: { code: '57014' } } }), 'abcdefgh')
    ).rejects.toThrow()
  })

  it('answers with the order sender', async () => {
    const r = await loadGiftPictureCard(
      fakeClient({ card: row(), order: { data: { from_name: 'Carmen y Carla' }, error: null } }),
      'abcdefgh'
    )
    expect(r?.kind).toBe('giftcard')
    expect(r?.source.senderName).toBe('Carmen y Carla')
  })

  it('still answers with the buyer when the from_name column is missing', async () => {
    const r = await loadGiftPictureCard(
      fakeClient({ card: row(), order: { data: null, error: { code: '42703' } } }),
      'abcdefgh'
    )
    expect(r?.source.senderName).toBe('Beto')
  })

  it('makes a certificate of a card that names treatments', async () => {
    const r = await loadGiftPictureCard(fakeClient({ card: row({ gift_treatment_names: ['Masaje'] }) }), 'abcdefgh')
    expect(r?.kind).toBe('certificate')
  })
})
