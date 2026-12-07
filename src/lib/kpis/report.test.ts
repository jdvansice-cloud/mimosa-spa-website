import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeTable } from './fakeSupabase.testutil'
import { DAY, NOW, onlineFixture } from './onlineFixture.testutil'

let db: ReturnType<typeof fakeSupabase>
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }))

import { getDayTransactions, getSalesReport } from './report'

const withDb = (tables: Record<string, FakeTable>) => {
  db = fakeSupabase(tables)
  return db
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('getSalesReport', () => {
  it('"Todas" counts the money paid online in the day, the total and last year', async () => {
    withDb(onlineFixture())
    const r = await getSalesReport('2026-12-01', DAY, 'all')

    expect(r.days).toEqual([{ date: DAY, visits: 0, saleCount: 5, net: 324.53, lyNet: 0 }])
    expect(r.totals.net).toBe(324.53)
    expect(r.totals.lyNet).toBe(100)
    expect(r.series.current[5]).toBe(324.53)
    expect(r.series.previous[2]).toBe(20)
  })

  it('counts it in the goal of a month to date (all of the same month last year)', async () => {
    withDb(onlineFixture())
    const r = await getSalesReport('2026-12-01', '2026-12-07', 'all')
    expect(r.lyFull).toEqual({ net: 100, kind: 'month' })
  })

  it('a spa shows none of it', async () => {
    const fake = withDb(onlineFixture())
    const sf = await getSalesReport('2026-12-01', '2026-12-07', 2)

    expect(sf.days[0]).toMatchObject({ date: DAY, net: 60 })
    expect(sf.totals).toMatchObject({ net: 60, lyNet: 0 })
    expect(sf.lyFull).toEqual({ net: 0, kind: 'month' })
    expect(fake.reads).not.toContain('kpi_daily_sales_online')

    withDb(onlineFixture())
    const cde = await getSalesReport('2026-12-01', DAY, 1)
    expect(cde.totals).toMatchObject({ net: 130, lyNet: 80 })
  })

  it('until the view exists, "Todas" is the sum of the spas, with no error', async () => {
    withDb(onlineFixture({ onlineView: false }))
    const r = await getSalesReport('2026-12-01', '2026-12-07', 'all')

    expect(r.days[0]).toMatchObject({ date: DAY, net: 190 })
    expect(r.totals).toMatchObject({ net: 190, lyNet: 80 })
    expect(r.lyFull).toEqual({ net: 80, kind: 'month' })
  })

  it('the gift card usage view does not read the online money', async () => {
    const fake = withDb(onlineFixture())
    const r = await getSalesReport('2026-12-01', DAY, 'all', true)
    expect(r.totals.net).toBe(0)
    expect(fake.reads).not.toContain('kpi_daily_sales_online')
  })
})

describe('getDayTransactions', () => {
  const nets = (list: Array<{ saleId: number; net: number }>) => list.map(t => [t.saleId, t.net])

  it('under "Todas" an online sale shows its money', async () => {
    withDb(onlineFixture())
    const list = await getDayTransactions(DAY, 'all')
    expect(nets(list)).toEqual([[1, 100], [2, 60], [3, 30], [4, 50], [5, 84.53]])
    expect(list[3].paymentTypes).toEqual(['Visa/MC Web'])
    // the day's list adds up to the day's row
    expect(list.reduce((s, t) => s + t.net, 0)).toBeCloseTo(324.53)
  })

  it("shows each sale at the time on the spa's clock, in the order of the spa's day", async () => {
    withDb(onlineFixture())
    const list = await getDayTransactions(DAY, 'all')
    // the database gives the two evening sales first: it stores them as 00:11 and 03:16
    expect(list.map(t => [t.saleId, t.time])).toEqual([[1, '10:00'], [2, '11:00'], [3, '12:00'], [4, '19:11'], [5, '22:16']])
  })

  it('under a spa it shows $0, as before', async () => {
    withDb(onlineFixture())
    expect(nets(await getDayTransactions(DAY, 2))).toEqual([[2, 60], [4, 0], [5, 0]])
  })

  it('until the view exists it shows $0 under "Todas" too, like the day row', async () => {
    withDb(onlineFixture({ onlineView: false }))
    expect(nets(await getDayTransactions(DAY, 'all'))).toEqual([[1, 100], [2, 60], [3, 30], [4, 0], [5, 0]])
  })

  it('the gift card usage list is unchanged', async () => {
    const fake = withDb(onlineFixture())
    expect(await getDayTransactions(DAY, 'all', true)).toEqual([])
    expect(fake.reads).not.toContain('kpi_daily_sales_online')
  })

  it('asks for the payment details only under "Todas": a spa and the gift card usage list run the query they always ran', async () => {
    const saleSelect = async (location: 'all' | 1 | 2, gcMode = false) => {
      const fake = withDb(onlineFixture())
      await getDayTransactions(DAY, location, gcMode)
      return fake.selects.filter(s => s.table === 'mb_sales').map(s => s.columns.split(','))
    }
    const before = 'id,sale_datetime,location_id,client_id,payment_types,gc_paid,comp_paid,total_paid'.split(',')

    expect(await saleSelect('all')).toEqual([[...before, 'payments']])
    expect(await saleSelect(1)).toEqual([before])
    expect(await saleSelect(2)).toEqual([before])
    expect(await saleSelect('all', true)).toEqual([before])
  })
})
