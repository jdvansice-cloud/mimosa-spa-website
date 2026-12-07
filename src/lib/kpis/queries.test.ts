import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, type FakeTable } from './fakeSupabase.testutil'
import { DAY, NOW, onlineFixture } from './onlineFixture.testutil'

let db: ReturnType<typeof fakeSupabase>
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }))

import { aggregateSales, buildLocationSplit, fetchOnlineDaily, getKpis, type ItemRow, type Supabase } from './queries'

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

describe('aggregateSales', () => {
  const items = onlineFixture().mb_sale_items as unknown as ItemRow[]

  it('counts money paid online when asked to, in the total and in the gift card slice', () => {
    const agg = aggregateSales(items, 'cash', true)
    expect(agg.net).toBeCloseTo(324.53)
    expect(agg.mixNet.giftcard).toBeCloseTo(164.53)
    expect(agg.mixNet.service).toBeCloseTo(160)
    expect(agg.saleCount).toBe(5)
  })

  it('leaves it out otherwise, as it always has', () => {
    const agg = aggregateSales(items, 'cash', false)
    expect(agg.net).toBeCloseTo(190)
    expect(agg.mixNet.giftcard).toBeCloseTo(30)
    expect(agg.saleCount).toBe(3)
    expect(aggregateSales(items).net).toBeCloseTo(190)
  })

  it('never counts it in the gift card usage view', () => {
    expect(aggregateSales(items, 'gc', true).net).toBe(0)
  })

  it("puts each sale at the hour on the spa's clock, not at the UTC hour Mindbody gives", () => {
    const byHour = [...aggregateSales(items, 'cash', true).byHour]
      .map(([hour, net]) => [hour, Math.round(net * 100) / 100])
      .sort(([a], [b]) => a - b)
    expect(byHour).toEqual([[10, 100], [11, 60], [12, 30], [19, 50], [22, 84.53]])
  })
})

describe('buildLocationSplit', () => {
  const range = { start: '2026-12-01', end: DAY }

  it('shows the two spas and an Online line when money was paid online', () => {
    const rows = [...(onlineFixture().kpi_daily_sales_cash as never[]), ...(onlineFixture().kpi_daily_sales_online as never[])]
    expect(buildLocationSplit(rows, range, 324.53)).toEqual([
      { locationId: 1, name: 'Costa del Este', net: 130, sharePct: 40 },
      { locationId: 2, name: 'San Francisco', net: 60, sharePct: 18 },
      { locationId: -1, name: 'Online', net: 134.53, sharePct: 41 },
    ])
  })

  it('shows only the two spas when nothing was paid online in the period', () => {
    const rows = onlineFixture().kpi_daily_sales_cash as never[]
    expect(buildLocationSplit(rows, range, 190)).toEqual([
      { locationId: 1, name: 'Costa del Este', net: 130, sharePct: 68 },
      { locationId: 2, name: 'San Francisco', net: 60, sharePct: 32 },
    ])
    // last year's online money is outside the period: no line for it
    const withLastYear = [...rows, { sale_date: '2025-12-03', location_id: -1, bucket: 'giftcard', net: 20 }]
    expect(buildLocationSplit(withLastYear, range, 190)).toHaveLength(2)
  })
})

describe('fetchOnlineDaily', () => {
  const asClient = (tables: Record<string, FakeTable>) => withDb(tables) as unknown as Supabase

  it('gives the rows of the dates asked for', async () => {
    const rows = await fetchOnlineDaily(asClient(onlineFixture()), '2026-12-01', DAY)
    expect(rows).toEqual([{ sale_date: DAY, location_id: -1, bucket: 'giftcard', net: 134.53 }])
  })

  it('gives null when the view does not exist yet', async () => {
    expect(await fetchOnlineDaily(asClient(onlineFixture({ onlineView: false })), '2026-12-01', DAY)).toBeNull()
    const pg = { kpi_daily_sales_online: { error: { code: '42P01', message: 'relation "public.kpi_daily_sales_online" does not exist' } } }
    expect(await fetchOnlineDaily(asClient(pg), '2026-12-01', DAY)).toBeNull()
  })

  it('does not hide any other failure', async () => {
    const down = { kpi_daily_sales_online: { error: { code: '57014', message: 'canceling statement due to statement timeout' } } }
    await expect(fetchOnlineDaily(asClient(down), '2026-12-01', DAY)).rejects.toThrow(/statement timeout/)
  })
})

describe('getKpis', () => {
  it('"Todas" counts the money paid online: total, mix, last year, the months and an Online line', async () => {
    withDb(onlineFixture())
    const k = await getKpis('mtd', 'all')

    expect(k.asOf).toBe(DAY)
    expect(k.sales.net).toBe(324.53)
    expect(k.sales.mix).toEqual({ service: 160, retail: 0, giftcard: 164.53 })
    expect(k.sales.lyNet).toBe(100)
    expect(k.monthly.net.cur[11]).toBe(324.53)
    expect(k.monthly.net.prev[11]).toBe(100)
    expect(k.goals?.net).toBe(100)
    // the day's point on the month chart
    expect(k.sales.series.current[5]).toBe(324.53)
    expect(k.locationSplit).toEqual([
      { locationId: 1, name: 'Costa del Este', net: 130, sharePct: 40 },
      { locationId: 2, name: 'San Francisco', net: 60, sharePct: 18 },
      { locationId: -1, name: 'Online', net: 134.53, sharePct: 41 },
    ])
  })

  it('no spa gets the online money in its budget progress', async () => {
    withDb(onlineFixture())
    const k = await getKpis('ytd', 'all')
    expect(k.budget?.perLocation?.map(p => [p.locationId, p.netYtd])).toEqual([[1, 130], [2, 60]])
  })

  describe('the hourly chart of a day', () => {
    type Series = { labels: string[]; current: Array<number | null>; previous: Array<number | null> }
    /** The hours that have money, by label. */
    const points = (s: Series, line: 'current' | 'previous' = 'current') =>
      Object.fromEntries(s.labels.map((label, i) => [label, s[line][i]] as const).filter(([, v]) => v))
    const usualHours = Array.from({ length: 15 }, (_, i) => `${7 + i}:00`) // 7:00 to 21:00

    /** The test data plus one more sale, in the tables the chart reads. */
    const withSale = (sale: { id: number; date: string; stored: string; location_id: number; net: number }) => {
      const tables = onlineFixture()
      const row = {
        id: sale.id, sale_date: sale.date, sale_datetime: `${sale.date}T${sale.stored}`, location_id: sale.location_id,
        client_id: `c${sale.id}`, payment_types: ['Visa/MC'], payments: [{ type: 'Visa/MC', amount: sale.net }],
        gc_paid: 0, comp_paid: 0, total_paid: sale.net,
      }
      const item = { sale_id: sale.id, line_no: 1, description: 'Masaje', bucket: 'service', net_amount: sale.net, returned: false, quantity: 1, sale: row }
      return {
        ...tables,
        mb_sales: [...(tables.mb_sales as never[]), row],
        mb_sale_items: [...(tables.mb_sale_items as never[]), item],
      }
    }

    it("shows each sale at the hour on the spa's clock, the ones paid online at night too", async () => {
      withDb(onlineFixture())
      const k = await getKpis('today', 'all')
      expect(k.sales.series.unit).toBe('hour')
      expect(points(k.sales.series)).toEqual({ '10:00': 100, '11:00': 60, '12:00': 30, '19:00': 50, '22:00': 84.53 })
    })

    it("leaves no sale off: its points add up to the day's sales", async () => {
      withDb(onlineFixture())
      const k = await getKpis('today', 'all')
      expect(k.sales.net).toBe(324.53)
      expect(k.sales.series.current.reduce<number>((sum, v) => sum + (v ?? 0), 0)).toBeCloseTo(324.53)
    })

    it('runs from 7:00 to 21:00 on a day with no sale outside those hours', async () => {
      withDb(onlineFixture())
      const k = await getKpis('today', 1)
      expect(k.sales.series.labels).toEqual(usualHours)
      expect(points(k.sales.series)).toEqual({ '10:00': 100, '12:00': 30 })
    })

    it('grows to the hour of a sale made after 21:59', async () => {
      withDb(onlineFixture())
      const k = await getKpis('today', 'all')
      expect(k.sales.series.labels).toEqual([...usualHours, '22:00'])
    })

    it('grows to the hour of a sale made before 7:00', async () => {
      // stored 06:40 = 1:40 in the morning at the spa, the same date
      withDb(withSale({ id: 6, date: DAY, stored: '06:40:00', location_id: 1, net: 45 }))
      const k = await getKpis('today', 1)
      expect(k.sales.series.labels).toEqual(['1:00', '2:00', '3:00', '4:00', '5:00', '6:00', ...usualHours])
      expect(points(k.sales.series)).toEqual({ '1:00': 45, '10:00': 100, '12:00': 30 })
    })

    it("shows last year's sales of that date at the spa's hour too, and grows for them", async () => {
      // stored 03:30 = 22:30 at the spa that same evening, a year before
      withDb(withSale({ id: 7, date: '2025-12-06', stored: '03:30:00', location_id: 1, net: 40 }))
      const k = await getKpis('today', 1)
      expect(points(k.sales.series, 'previous')).toEqual({ '22:00': 40 })
      expect(k.sales.series.labels).toEqual([...usualHours, '22:00'])
      expect(points(k.sales.series)).toEqual({ '10:00': 100, '12:00': 30 })
    })
  })

  it('San Francisco, where Mindbody files the online sales, shows none of it', async () => {
    const fake = withDb(onlineFixture())
    const k = await getKpis('mtd', 2)

    expect(k.sales.net).toBe(60)
    expect(k.sales.mix.giftcard).toBe(0)
    expect(k.sales.lyNet).toBe(0)
    expect(k.monthly.net.cur[11]).toBe(60)
    expect(k.locationSplit).toBeNull()
    expect(fake.reads).not.toContain('kpi_daily_sales_online')
  })

  it('Costa del Este is as before', async () => {
    withDb(onlineFixture())
    const k = await getKpis('mtd', 1)
    expect(k.sales.net).toBe(130)
    expect(k.sales.lyNet).toBe(80)
  })

  it('until the view exists, "Todas" is the sum of the spas, with no error', async () => {
    withDb(onlineFixture({ onlineView: false }))
    const k = await getKpis('mtd', 'all')

    expect(k.sales.net).toBe(190)
    expect(k.sales.mix.giftcard).toBe(30)
    expect(k.sales.lyNet).toBe(80)
    expect(k.monthly.net.cur[11]).toBe(190)
    expect(k.locationSplit).toEqual([
      { locationId: 1, name: 'Costa del Este', net: 130, sharePct: 68 },
      { locationId: 2, name: 'San Francisco', net: 60, sharePct: 32 },
    ])
  })

  it('the gift card usage view does not read the online money', async () => {
    const fake = withDb(onlineFixture())
    const k = await getKpis('mtd', 'all', true)
    expect(k.sales.net).toBe(0)
    expect(fake.reads).not.toContain('kpi_daily_sales_online')
  })

  describe('the payment details of each sale', () => {
    const itemSelects = (fake: ReturnType<typeof fakeSupabase>) =>
      fake.selects.filter(s => s.table === 'mb_sale_items').map(s => s.columns)

    it('are asked for under "Todas", where the online part is counted', async () => {
      const fake = withDb(onlineFixture())
      await getKpis('today', 'all')
      const asked = itemSelects(fake)
      expect(asked.length).toBeGreaterThan(0)
      for (const columns of asked) expect(columns).toContain('payments')
    })

    it('are not asked for under a spa or in the gift card usage view: those run the query they always ran', async () => {
      for (const [location, gcMode] of [[1, false], [2, false], ['all', true]] as const) {
        const fake = withDb(onlineFixture())
        await getKpis('today', location, gcMode)
        const asked = itemSelects(fake)
        expect(asked.length).toBeGreaterThan(0)
        for (const columns of asked) expect(columns, `${location} ${gcMode}`).not.toContain('payments')
      }
    })
  })
})
