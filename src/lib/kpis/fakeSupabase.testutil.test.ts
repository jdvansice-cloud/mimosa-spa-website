import { describe, expect, it } from 'vitest'
import { fakeSupabase } from './fakeSupabase.testutil'

// The KPI tests are only as good as this stand-in: where it is more forgiving
// than the real client, a broken reader passes. These pin the two places where
// that mattered (review of 2026-12-07).

type Query = PromiseLike<{ data: unknown; error: unknown }> & Record<string, (...args: unknown[]) => Query>

const ONE = {
  id: 1,
  bucket: 'service',
  net: 10,
  status: 'Completed',
  sale: { sale_date: '2026-12-06', location_id: 1, payments: [{ type: 'Efectivo', amount: 10 }] },
}
const TWO = {
  id: 2,
  bucket: 'giftcard',
  net: 20,
  status: 'Cancelled',
  sale: { sale_date: '2026-12-07', location_id: 2, payments: [] },
}

const db = () => fakeSupabase({ items: [ONE, TWO] })
const from = (fake: ReturnType<typeof fakeSupabase>) => fake.from('items') as Query
const rows = async (q: Query) => (await q).data

describe('fakeSupabase, the stand-in the KPI tests read from', () => {
  it('gives back only the columns asked for, as the real client does', async () => {
    expect(await rows(from(db()).select('id,net'))).toEqual([{ id: 1, net: 10 }, { id: 2, net: 20 }])
    expect(await rows(from(db()).select('*').eq('id', 1))).toEqual([ONE])
  })

  it('gives back only the columns asked for of an embedded row, and still filters on the others', async () => {
    const q = from(db()).select('id,sale:sales!inner(sale_date)').eq('sale.location_id', 2)
    expect(await rows(q)).toEqual([{ id: 2, sale: { sale_date: '2026-12-07' } }])
  })

  it('records the columns each read asked for', async () => {
    const fake = db()
    await from(fake).select('id,net').eq('id', 1)
    expect(fake.selects).toEqual([{ table: 'items', columns: 'id,net' }])
  })

  it('applies "not like" and "not in"', async () => {
    expect(await rows(from(db()).select('id').not('bucket', 'like', 'gift%'))).toEqual([{ id: 1 }])
    expect(await rows(from(db()).select('id').not('status', 'in', '("Cancelled","LateCancelled")'))).toEqual([{ id: 1 }])
  })

  it('refuses a filter it cannot apply, instead of ignoring it', () => {
    expect(() => from(db()).select('*').ilike('bucket', 's%')).toThrow(/ilike/)
    expect(() => from(db()).select('*').not('net', 'gt', 5)).toThrow(/not.*gt/)
  })

  it('still lets a read be ordered and limited', async () => {
    expect(await rows(from(db()).select('id').order('id', { ascending: true }).limit(5))).toHaveLength(2)
  })
})
