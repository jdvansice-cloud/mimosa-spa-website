import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recipientPosition } from './recipientPosition'

type Line = { item_type: string; gc_recipient_email: string | null; gc_recipient_name?: string | null; gc_delivery_date: string | null; sort_order: number }

/** A purchase as the database holds it: one order row and its lines. */
function db(orderNumber: string | null, lines: Line[], opts: { fail?: boolean } = {}) {
  const asked: string[] = []
  const client = {
    from(table: string) {
      asked.push(table)
      if (opts.fail) throw new Error('database unreachable')
      if (table === 'orders') {
        return {
          select: () => ({
            eq: (_col: string, value: string) => ({
              maybeSingle: async () => ({ data: value === orderNumber ? { id: 'o1' } : null, error: null }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: [...lines].sort((a, b) => a.sort_order - b.sort_order), error: null }),
          }),
        }),
      }
    },
  }
  return { client: client as unknown as SupabaseClient, asked }
}

const card = (sort_order: number, email: string | null, date: string | null = null): Line => ({
  item_type: 'gift_card', gc_recipient_email: email, gc_delivery_date: date, sort_order,
})

describe('a card’s place among the cards one person receives', () => {
  // The first card's email goes out before the second card's row exists
  // (MO-0003FE: G1 emailed at 22:20:00, G2 created at 22:20:01), so the count
  // is read from the purchase's lines, which are complete from the start.
  it('numbers both cards of a purchase for the same person, from the purchase’s lines', async () => {
    const { client } = db('MO-0003FE', [card(1, 'gaby@example.com'), card(2, 'gaby@example.com')])
    expect(await recipientPosition(client, 'MO-0003FE-G1')).toEqual({ index: 1, total: 2 })
    expect(await recipientPosition(client, 'MO-0003FE-G2')).toEqual({ index: 2, total: 2 })
  })

  it('counts gift cards only, in the order of the purchase', async () => {
    const service: Line = { item_type: 'service', gc_recipient_email: null, gc_delivery_date: null, sort_order: 1 }
    const { client } = db('MO-000400', [card(3, 'gaby@example.com'), service, card(2, 'pedro@example.com'), card(4, 'gaby@example.com')])
    // gift cards in order: pedro (G1), gaby (G2), gaby (G3)
    expect(await recipientPosition(client, 'MO-000400-G1')).toBeNull()
    expect(await recipientPosition(client, 'MO-000400-G2')).toEqual({ index: 1, total: 2 })
    expect(await recipientPosition(client, 'MO-000400-G3')).toEqual({ index: 2, total: 2 })
  })

  it('notes when the cards for one address are for different people', async () => {
    const { client } = db('MO-0003FF', [
      { ...card(1, 'gaby@example.com'), gc_recipient_name: 'TT' },
      { ...card(2, 'gaby@example.com'), gc_recipient_name: 'PEPE' },
    ])
    expect(await recipientPosition(client, 'MO-0003FF-G1')).toEqual({ index: 1, total: 2, mixed: true })
    expect(await recipientPosition(client, 'MO-0003FF-G2')).toEqual({ index: 2, total: 2, mixed: true })
  })

  it('does not number a single card', async () => {
    const { client } = db('MO-0003FD', [card(1, 'gaby@example.com')])
    expect(await recipientPosition(client, 'MO-0003FD-G1')).toBeNull()
  })

  it('does not look anything up for a card sold on its own by the old shop', async () => {
    const { client, asked } = db('MO-0003FE', [card(1, 'gaby@example.com'), card(2, 'gaby@example.com')])
    expect(await recipientPosition(client, 'GC260921-6AABD4')).toBeNull()
    expect(asked).toEqual([])
  })

  it('gives no number when the purchase cannot be found', async () => {
    const { client } = db(null, [])
    expect(await recipientPosition(client, 'MO-0003FE-G1')).toBeNull()
  })

  it('never stops the card from being sent: a failed lookup means no number', async () => {
    const { client } = db('MO-0003FE', [], { fail: true })
    expect(await recipientPosition(client, 'MO-0003FE-G1')).toBeNull()
  })
})
