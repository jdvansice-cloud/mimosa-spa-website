import { createClient } from '@supabase/supabase-js'
import { LOCATION_IDS, LOCATION_MANAGERS, LOCATION_NAMES, MONTHLY_BUDGETS, PANAMA_TZ } from './constants'
import { addDays, panamaToday } from './sync'
import { ONLINE_LOCATION_ID, ONLINE_LOCATION_NAME, saleShares, type StoredPayment } from './payments'
import { saleSpaHour } from './saleTime'

// ===========================================
// KPI aggregation for the /admin/kpis dashboard.
// All money figures are net of ITBMS (per-item tax split out at sync time),
// tips excluded, returned items excluded.
// Periods: today | mtd (month to date) | ytd (year to date).
// Every metric is compared against the same period last year, and the
// monthly drill-downs compare the current year against the previous year.
// Bulk history comes from the kpi_daily_* SQL views (migration 20260707);
// raw rows are only fetched for the current period (staff attribution,
// top services) and small cohort windows.
// ===========================================

export type KpiPeriod = 'today' | 'mtd' | 'lastmonth' | 'ytd'
export type KpiLocation = 'all' | 1 | 2

export interface KpiSeries {
  unit: 'hour' | 'day' | 'month'
  labels: string[]
  /** Selected period, this year. null = bucket not reached yet. */
  current: Array<number | null>
  /** Same period last year. */
  previous: Array<number | null>
}

export interface KpiMonthlySeries {
  cur: Array<number | null> // Jan..Dec of current year; null = future month
  prev: Array<number | null> // Jan..Dec of previous year
}

export interface KpiPayload {
  period: KpiPeriod
  location: KpiLocation
  /** Last complete day included — the dashboard never counts today's partial data. */
  asOf: string
  range: { start: string; end: string }
  lyRange: { start: string; end: string }
  updatedAt: string | null
  sales: {
    net: number
    lyNet: number
    /** Full previous period (complete LY month for mtd, complete LY year for ytd) — the "goal". */
    lyPeriodTotal: number | null
    saleCount: number
    avgTicket: number
    lyAvgTicket: number
    mix: { service: number; retail: number; giftcard: number }
    series: KpiSeries
  }
  /** Client visits: one client on one day = 1 visit, regardless of treatments. */
  visits: { count: number; lyCount: number }
  /** Treatments: appointment count (a visit can include several treatments). */
  treatments: { count: number; lyCount: number }
  newClients: { count: number; lyCount: number }
  /** Full previous period per metric (complete LY month/year) — null for already-complete periods. */
  goals: {
    net: number
    avgTicket: number
    visits: number
    newClients: number
    noShowRate: number
  } | null
  monthly: {
    labels: string[]
    curYear: number
    prevYear: number
    net: KpiMonthlySeries
    avgTicket: KpiMonthlySeries
    visits: KpiMonthlySeries
    newClients: KpiMonthlySeries
    noShowRate: KpiMonthlySeries
  }
  retention: {
    cohortMonth: string
    cohortSize: number
    returned: number
    rate: number | null
    lyCohortSize: number
    lyReturned: number
    lyRate: number | null
  }
  prebooked: { clientsSeen: number; withNext: number; rate: number | null }
  noShow: { count: number; rate: number | null; lyRate: number | null }
  /** Booking channel of the period's appointments (online = made on the website). */
  channels: { online: number; direct: number } | null
  /** Ownership budget for the selected scope/period (null in gc mode or years without a budget). */
  budget: {
    year: number
    annual: number
    /** Ownership's month budget (mtd/lastmonth) or the annual budget (ytd). */
    periodTarget: number
    /** Where sales should be by asOf at budget pace (null for complete periods). */
    expectedToDate: number | null
    perLocation: Array<{ locationId: number; name: string; manager: string; annual: number; netYtd: number }> | null
  } | null
  topServices: Array<{ name: string; net: number; count: number }>
  /** Top 25 spenders in the period (UI shows 10, expandable). */
  topClients: Array<{ name: string; visits: number; net: number }>
  staff: Array<{ name: string; visits: number; hours: number; net: number }>
  locationSplit: Array<{ locationId: number; name: string; net: number; sharePct: number }> | null
}

export const MONTH_LABELS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

export interface ItemRow {
  sale_id: number
  description: string | null
  bucket: string
  net_amount: number
  returned: boolean
  quantity: number
  sale: {
    sale_date: string
    /** The spa's date + the UTC time of day: read the hour with saleSpaHour. */
    sale_datetime: string
    location_id: number
    client_id: string | null
    gc_paid: number | null
    comp_paid: number | null
    total_paid: number | null
    /** Read only where the online share is counted ("Todas"). */
    payments?: StoredPayment[] | null
  }
}

/**
 * Money basis per sale: 'cash' = share NOT paid with gift card (money received
 * at the register), 'gc' = share paid WITH a gift card (redemptions).
 * Sales synced before payments existed have total_paid null → all cash.
 */
export type MoneyMode = 'cash' | 'gc'

/**
 * Per-sale money factors. Tips are part of total_paid but not of the items,
 * so they're excluded from the denominator (matches Mindbody's report exactly).
 * Tip line items are tax-free, so net_amount == their gross.
 * `includeOnline` (the "Todas" scope) adds the part paid on the website, which
 * a spa's own figures never count: see saleShares.
 */
function buildSaleFactors(items: ItemRow[], mode: MoneyMode, includeOnline = false): Map<number, number> {
  const tips = new Map<number, number>()
  const sales = new Map<number, ItemRow['sale']>()
  for (const it of items) {
    sales.set(it.sale_id, it.sale)
    if (it.bucket === 'tip' && !it.returned) {
      tips.set(it.sale_id, (tips.get(it.sale_id) ?? 0) + (Number(it.net_amount) || 0))
    }
  }
  const out = new Map<number, number>()
  for (const [id, sale] of sales) {
    const shares = saleShares(sale, tips.get(id) ?? 0)
    out.set(id, mode === 'gc' ? shares.gc : shares.spa + (includeOnline ? shares.online : 0))
  }
  return out
}

interface ApptRow {
  id: number
  start_datetime: string
  duration_min: number | null
  status: string
  location_id: number
  staff_id: number | null
  staff_name: string | null
  client_id: string | null
  first_appointment: boolean
}

export interface DailySaleRow { sale_date: string; location_id: number; bucket: string; net: number }
export interface DailyCountRow { sale_date: string; location_id: number; sale_count: number }
export interface DailyApptRow { day: string; location_id: number; visits: number; missed: number; new_clients: number }
export interface DailyClientVisitRow { day: string; location_id: number; visits: number; treatments: number }

const CANCELLED_STATUSES = new Set(['Cancelled', 'LateCancelled', 'NoShow'])
const MISSED_STATUSES = new Set(['NoShow', 'LateCancelled'])

export function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}
export type Supabase = ReturnType<typeof serviceClient>

export function minusOneYear(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10)
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate()
}

function lastDayOfMonth(year: number, month1: number): string {
  return new Date(Date.UTC(year, month1, 0)).toISOString().slice(0, 10)
}

function panamaNowStamp(): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: PANAMA_TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date())
  return `${panamaToday()}T${time}`
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function rangeFor(period: KpiPeriod, today: string): { start: string; end: string } {
  switch (period) {
    case 'today': return { start: today, end: today }
    case 'mtd': return { start: `${today.slice(0, 7)}-01`, end: today }
    case 'lastmonth': {
      const [y, m] = today.split('-').map(Number)
      const py = m === 1 ? y - 1 : y
      const pm = m === 1 ? 12 : m - 1
      return { start: `${py}-${String(pm).padStart(2, '0')}-01`, end: lastDayOfMonth(py, pm) }
    }
    case 'ytd': return { start: `${today.slice(0, 4)}-01-01`, end: today }
  }
}

/** Latest full month whose 90-day return window has already closed. */
function cohortMonthFor(today: string): { start: string; end: string; label: string } {
  const [y, m] = today.split('-').map(Number)
  for (let back = 3; back <= 12; back++) {
    const dt = new Date(Date.UTC(y, m - 1 - back, 1))
    const cy = dt.getUTCFullYear()
    const cm = dt.getUTCMonth() + 1
    const end = lastDayOfMonth(cy, cm)
    if (addDays(end, 90) <= today) {
      return { start: `${cy}-${String(cm).padStart(2, '0')}-01`, end, label: `${cy}-${String(cm).padStart(2, '0')}` }
    }
  }
  const fallback = `${y - 1}-${String(m).padStart(2, '0')}`
  return { start: `${fallback}-01`, end: lastDayOfMonth(y - 1, m), label: fallback }
}

// Paged fetch — supabase caps responses at 1000 rows per request.
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const PAGE = 1000
  const all: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

/**
 * `withPayments` also reads each sale's payment details, which only the online
 * share needs ("Todas", see saleShares). Every other scope runs the query it
 * ran before online money was counted.
 */
async function fetchItems(
  supabase: Supabase,
  start: string,
  end: string,
  location: KpiLocation,
  withPayments = false
): Promise<ItemRow[]> {
  const saleColumns = `sale_date,sale_datetime,location_id,client_id,gc_paid,comp_paid,total_paid${withPayments ? ',payments' : ''}`
  // NB: deterministic .order() is required — PostgREST pagination without it
  // returns unstable row order and pages can miss/duplicate rows.
  return fetchAll<ItemRow>((from, to) => {
    let q = supabase
      .from('mb_sale_items')
      .select(`sale_id,line_no,description,bucket,net_amount,returned,quantity,sale:mb_sales!inner(${saleColumns})`)
      .gte('sale.sale_date', start)
      .lte('sale.sale_date', end)
    if (location !== 'all') q = q.eq('sale.location_id', location)
    return q
      .order('sale_id', { ascending: true })
      .order('line_no', { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: ItemRow[] | null; error: { message: string } | null }>
  })
}

async function fetchAppts(
  supabase: Supabase,
  startStamp: string,
  endStamp: string,
  location: KpiLocation
): Promise<ApptRow[]> {
  return fetchAll<ApptRow>((from, to) => {
    let q = supabase
      .from('mb_appointments')
      .select('id,start_datetime,duration_min,status,location_id,staff_id,staff_name,client_id,first_appointment')
      .gte('start_datetime', startStamp)
      .lte('start_datetime', endStamp)
    if (location !== 'all') q = q.eq('location_id', location)
    return q.order('id', { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: ApptRow[] | null; error: { message: string } | null }>
  })
}

export function fetchDaily<T>(supabase: Supabase, view: string, dateCol: string, start: string, end: string, location: KpiLocation): Promise<T[]> {
  // Deterministic ordering — without it PostgREST pages over a grouped view
  // come back in unstable order and rows get lost/duplicated across pages.
  const orderCols = view === 'kpi_daily_sales' || view === 'kpi_daily_sales_cash'
    ? [dateCol, 'location_id', 'bucket']
    : [dateCol, 'location_id']
  return fetchAll<T>((from, to) => {
    let q = supabase.from(view).select('*').gte(dateCol, start).lte(dateCol, end)
    if (location !== 'all') q = q.eq('location_id', location)
    for (const col of orderCols) q = q.order(col, { ascending: true })
    return q.range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: { message: string } | null }>
  })
}

/** PostgREST's and Postgres's codes for a table or view that does not exist. */
const MISSING_RELATION_CODES = new Set(['PGRST205', '42P01'])

/**
 * The money paid online (website), per day and bucket, from the view
 * kpi_daily_sales_online; its rows carry the stand-in location
 * ONLINE_LOCATION_ID. Null when the view does not exist yet (migration
 * 20261207 not run): the caller then counts no online money anywhere, exactly
 * as before the view.
 */
export async function fetchOnlineDaily(supabase: Supabase, start: string, end: string): Promise<DailySaleRow[] | null> {
  const PAGE = 1000
  const all: DailySaleRow[] = []
  for (let from = 0; ; from += PAGE) {
    // Deterministic ordering, as in fetchDaily: pages over a grouped view are unstable without it.
    const { data, error } = (await supabase
      .from('kpi_daily_sales_online')
      .select('*')
      .gte('sale_date', start)
      .lte('sale_date', end)
      .order('sale_date', { ascending: true })
      .order('bucket', { ascending: true })
      .range(from, from + PAGE - 1)) as { data: DailySaleRow[] | null; error: { code?: string; message: string } | null }
    if (error) {
      if (error.code && MISSING_RELATION_CODES.has(error.code)) return null
      throw new Error(error.message)
    }
    const rows = data ?? []
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

// ---------- aggregation helpers over view rows ----------

const inRange = (d: string, r: { start: string; end: string }) => d >= r.start && d <= r.end

/** The "Por sucursal" card: the two spas, and Online when money was paid online in the period. */
export function buildLocationSplit(
  rows: DailySaleRow[],
  range: { start: string; end: string },
  totalNet: number
): NonNullable<KpiPayload['locationSplit']> {
  const byLoc = new Map<number, number>()
  for (const row of rows) {
    if (inRange(row.sale_date, range)) byLoc.set(row.location_id, (byLoc.get(row.location_id) ?? 0) + Number(row.net))
  }
  const line = (locationId: number, name: string) => {
    const net = byLoc.get(locationId) ?? 0
    return { locationId, name, net: round2(net), sharePct: totalNet > 0 ? Math.round((100 * net) / totalNet) : 0 }
  }
  const split = [...LOCATION_IDS].map(id => line(id, LOCATION_NAMES[id]))
  const online = line(ONLINE_LOCATION_ID, ONLINE_LOCATION_NAME)
  if (online.net !== 0) split.push(online)
  return split
}

function sumSales(rows: DailySaleRow[], r: { start: string; end: string }): number {
  let net = 0
  for (const row of rows) if (inRange(row.sale_date, r)) net += Number(row.net)
  return net
}

function sumCounts(rows: DailyCountRow[], r: { start: string; end: string }): number {
  let n = 0
  for (const row of rows) if (inRange(row.sale_date, r)) n += row.sale_count
  return n
}

/** month index 0-11 for a YYYY-MM-DD in the given year, or -1. */
function monthIdx(date: string, year: number): number {
  return Number(date.slice(0, 4)) === year ? Number(date.slice(5, 7)) - 1 : -1
}

function nullFuture(arr: number[], lastValidIdx: number): Array<number | null> {
  return arr.map((v, i) => (i > lastValidIdx ? null : v))
}

// ---------- current-period aggregation over raw rows ----------

export interface SalesAgg {
  net: number
  saleCount: number
  mixNet: { service: number; retail: number; giftcard: number }
  /** Net by hour on the spa's clock (0 to 23). */
  byHour: Map<number, number>
  byClient: Map<string, number>
  serviceByName: Map<string, { net: number; count: number }>
  serviceByClientDate: Map<string, number>
}

export function aggregateSales(items: ItemRow[], mode: MoneyMode = 'cash', includeOnline = false): SalesAgg {
  const agg: SalesAgg = {
    net: 0, saleCount: 0,
    mixNet: { service: 0, retail: 0, giftcard: 0 },
    byHour: new Map(), byClient: new Map(),
    serviceByName: new Map(), serviceByClientDate: new Map(),
  }
  const factors = buildSaleFactors(items, mode, includeOnline)
  const saleIds = new Set<number>()
  for (const it of items) {
    if (it.returned || it.bucket === 'tip') continue
    const factor = factors.get(it.sale_id) ?? (mode === 'cash' ? 1 : 0)
    if (factor <= 0) continue
    const net = (Number(it.net_amount) || 0) * factor
    agg.net += net
    saleIds.add(it.sale_id)
    if (it.bucket === 'service' || it.bucket === 'retail' || it.bucket === 'giftcard') {
      agg.mixNet[it.bucket] += net
    }
    const hour = saleSpaHour(it.sale.sale_datetime)
    agg.byHour.set(hour, (agg.byHour.get(hour) ?? 0) + net)
    if (it.sale.client_id) {
      agg.byClient.set(it.sale.client_id, (agg.byClient.get(it.sale.client_id) ?? 0) + net)
    }
    if (it.bucket === 'service') {
      const name = (it.description || 'Servicio').trim()
      const cur = agg.serviceByName.get(name) ?? { net: 0, count: 0 }
      cur.net += net
      cur.count += Number(it.quantity) || 1
      agg.serviceByName.set(name, cur)
      if (it.sale.client_id) {
        const key = `${it.sale.client_id}|${it.sale.sale_date}|${it.sale.location_id}`
        agg.serviceByClientDate.set(key, (agg.serviceByClientDate.get(key) ?? 0) + net)
      }
    }
  }
  agg.saleCount = saleIds.size
  return agg
}

/**
 * Visit sessions: one client ID's CONTINUOUS block of treatments with ONE
 * therapist in a day. Therapist change (couple under one account) or a gap
 * > 60 min (same ID returning later) = a separate visit. Mirrors the
 * kpi_daily_client_visits SQL view exactly.
 */
const VISIT_GAP_MS = 60 * 60_000

interface SessionAppt {
  client_id: string | null
  location_id: number
  start_datetime: string
  duration_min: number | null
  staff_id: number | null
  staff_name?: string | null
}

function visitSessionsByClient(appts: SessionAppt[]): { total: number; byClient: Map<string, number> } {
  const byClient = new Map<string, number>()
  let anonymous = 0
  const groups = new Map<string, Array<{ s: number; e: number }>>()
  for (const a of appts) {
    if (!a.client_id) { anonymous++; continue }
    const day = a.start_datetime.slice(0, 10)
    const staffKey = a.staff_id ?? a.staff_name ?? 'x'
    const key = `${a.client_id}|${day}|${a.location_id}|${staffKey}`
    const s = Date.parse(a.start_datetime.replace(' ', 'T'))
    if (!Number.isFinite(s)) continue
    const list = groups.get(key) ?? []
    list.push({ s, e: s + (a.duration_min ?? 60) * 60_000 })
    groups.set(key, list)
  }
  let total = anonymous
  for (const [key, list] of groups) {
    const clientId = key.slice(0, key.indexOf('|'))
    list.sort((a, b) => a.s - b.s)
    let prevEnd = -Infinity
    for (const iv of list) {
      if (iv.s > prevEnd + VISIT_GAP_MS) {
        total++
        byClient.set(clientId, (byClient.get(clientId) ?? 0) + 1)
      }
      prevEnd = Math.max(prevEnd, iv.e)
    }
  }
  return { total, byClient }
}

export function countVisitSessions(appts: SessionAppt[]): number {
  return visitSessionsByClient(appts).total
}

function visitStats(appts: ApptRow[]) {
  const visits = appts.filter(a => !CANCELLED_STATUSES.has(a.status))
  const missed = appts.filter(a => MISSED_STATUSES.has(a.status)).length
  const attempted = visits.length + missed
  const newClientIds = new Set(
    visits.filter(a => a.first_appointment && a.client_id).map(a => a.client_id as string)
  )
  return {
    visits,
    visitCount: visits.length,
    clientVisitCount: countVisitSessions(visits),
    missed,
    noShowRate: attempted > 0 ? missed / attempted : null,
    newClients: newClientIds.size,
  }
}

function cohortStats(cohortAppts: ApptRow[], windowAppts: ApptRow[]) {
  const firstByClient = new Map<string, string>()
  for (const a of cohortAppts) {
    if (CANCELLED_STATUSES.has(a.status) || !a.first_appointment || !a.client_id) continue
    const prev = firstByClient.get(a.client_id)
    if (!prev || a.start_datetime < prev) firstByClient.set(a.client_id, a.start_datetime)
  }
  let returned = 0
  for (const [clientId, firstStamp] of firstByClient) {
    const deadline = addDays(firstStamp.slice(0, 10), 90)
    const cameBack = windowAppts.some(a =>
      a.client_id === clientId &&
      !CANCELLED_STATUSES.has(a.status) &&
      a.start_datetime > firstStamp &&
      a.start_datetime.slice(0, 10) <= deadline
    )
    if (cameBack) returned++
  }
  const size = firstByClient.size
  return { size, returned, rate: size > 0 ? returned / size : null }
}

// ---------- series builders ----------

/** The chart of a day shows these hours on the spa's clock, and any other hour with money in it. */
const CHART_FIRST_HOUR = 7
const CHART_LAST_HOUR = 21

function hourlySeries(cur: SalesAgg, lyItems: ItemRow[], nowHour: number, mode: MoneyMode, includeOnline: boolean): KpiSeries {
  const lyByHour = new Map<number, number>()
  const lyFactors = buildSaleFactors(lyItems, mode, includeOnline)
  for (const it of lyItems) {
    if (it.returned || it.bucket === 'tip') continue
    const factor = lyFactors.get(it.sale_id) ?? (mode === 'cash' ? 1 : 0)
    if (factor <= 0) continue
    const h = saleSpaHour(it.sale.sale_datetime)
    lyByHour.set(h, (lyByHour.get(h) ?? 0) + (Number(it.net_amount) || 0) * factor)
  }
  // 7:00 to 21:00, grown to the hour of any money outside it (a card bought on
  // the website at night), so the points of each line add up to its day.
  const withMoney = [...cur.byHour, ...lyByHour].filter(([, net]) => round2(net) !== 0).map(([h]) => h)
  const first = Math.min(CHART_FIRST_HOUR, ...withMoney)
  const last = Math.max(CHART_LAST_HOUR, ...withMoney)
  const HOURS = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  return {
    unit: 'hour',
    labels: HOURS.map(h => `${h}:00`),
    current: HOURS.map(h => (h > nowHour ? null : round2(cur.byHour.get(h) ?? 0))),
    previous: HOURS.map(h => round2(lyByHour.get(h) ?? 0)),
  }
}

function dailySeries(
  salesDaily: DailySaleRow[],
  range: { start: string; end: string },
  lyRange: { start: string; end: string },
  today: string
): KpiSeries {
  const [y, m] = range.start.split('-').map(Number)
  const [ly, lm] = lyRange.start.split('-').map(Number)
  const nDays = Math.max(daysInMonth(y, m), daysInMonth(ly, lm))
  const cur = new Array<number>(nDays).fill(0)
  const prev = new Array<number>(nDays).fill(0)
  const curPrefix = range.start.slice(0, 8)
  const prevPrefix = lyRange.start.slice(0, 8)
  for (const row of salesDaily) {
    if (row.sale_date.startsWith(curPrefix)) cur[Number(row.sale_date.slice(8, 10)) - 1] += Number(row.net)
    else if (row.sale_date.startsWith(prevPrefix)) prev[Number(row.sale_date.slice(8, 10)) - 1] += Number(row.net)
  }
  // Only cut the current line short when charting the in-progress month
  const isCurrentMonth = range.start.slice(0, 7) === today.slice(0, 7)
  const todayDay = isCurrentMonth ? Number(today.slice(8, 10)) - 1 : Infinity
  const lyDays = daysInMonth(ly, lm)
  return {
    unit: 'day',
    labels: Array.from({ length: nDays }, (_, i) => String(i + 1)),
    current: cur.map((v, i) => (i > todayDay || i >= daysInMonth(y, m) ? null : round2(v))),
    previous: prev.map((v, i) => (i >= lyDays ? null : round2(v))),
  }
}

interface GcUsageRow { sale_date: string; location_id: number; net: number; tx_count: number }

export async function getKpis(period: KpiPeriod, location: KpiLocation, gcMode = false): Promise<KpiPayload> {
  const supabase = serviceClient()
  const mode: MoneyMode = gcMode ? 'gc' : 'cash'
  // Complete days only: everything is calculated through yesterday, so a
  // half-elapsed day never distorts totals or YoY comparisons.
  const asOf = addDays(panamaToday(), -1)
  const curYear = Number(asOf.slice(0, 4))
  const prevYear = curYear - 1
  const curMonthIdx = Number(asOf.slice(5, 7)) - 1
  const range = rangeFor(period, asOf)
  const lyRange = { start: minusOneYear(range.start), end: minusOneYear(range.end) }
  const cohort = cohortMonthFor(asOf)
  const lyCohort = { start: minusOneYear(cohort.start), end: minusOneYear(cohort.end) }
  const nowStamp = panamaNowStamp()
  // lyRange can reach before Jan 1 of the previous year (e.g. "last month"
  // in January compares against December two calendar years back).
  const defaultViewStart = `${prevYear}-01-01`
  const viewStart = lyRange.start < defaultViewStart ? lyRange.start : defaultViewStart

  // Money paid online counts in "Todas" only, never in a spa's own figures
  // and never in the gift card usage view.
  const onlineScope = location === 'all' && !gcMode

  const noAppts = Promise.resolve([] as ApptRow[])
  const [
    curItems, lyDayItems,
    salesDailyRaw, countsDailyRaw, apptsDaily, cvDaily,
    curAppts, futureAppts,
    cohortWindowAppts, lyCohortWindowAppts,
    syncState,
    onlineDaily,
  ] = await Promise.all([
    fetchItems(supabase, range.start, range.end, location, onlineScope),
    period === 'today' ? fetchItems(supabase, lyRange.start, lyRange.end, location, onlineScope) : Promise.resolve([] as ItemRow[]),
    gcMode
      ? fetchDaily<GcUsageRow>(supabase, 'kpi_daily_gc_usage', 'sale_date', viewStart, asOf, location)
      : fetchDaily<DailySaleRow>(supabase, 'kpi_daily_sales_cash', 'sale_date', viewStart, asOf, location),
    gcMode
      ? Promise.resolve([] as DailyCountRow[])
      : fetchDaily<DailyCountRow>(supabase, 'kpi_daily_sale_counts', 'sale_date', viewStart, asOf, location),
    fetchDaily<DailyApptRow>(supabase, 'kpi_daily_appointments', 'day', viewStart, asOf, location),
    gcMode
      ? Promise.resolve([] as DailyClientVisitRow[])
      : fetchDaily<DailyClientVisitRow>(supabase, 'kpi_daily_client_visits', 'day', viewStart, asOf, location),
    // Appointment-based metrics don't apply to the gift-card view
    gcMode ? noAppts : fetchAppts(supabase, `${range.start}T00:00:00`, `${range.end}T23:59:59`, location),
    gcMode ? noAppts : fetchAppts(supabase, nowStamp, `${addDays(asOf, 91)}T23:59:59`, location),
    gcMode ? noAppts : fetchAppts(supabase, `${cohort.start}T00:00:00`, `${addDays(cohort.end, 91)}T23:59:59`, location),
    gcMode ? noAppts : fetchAppts(supabase, `${lyCohort.start}T00:00:00`, `${addDays(lyCohort.end, 91)}T23:59:59`, location),
    supabase.from('kpi_sync_state').select('updated_at').eq('key', 'sales_last_sync').maybeSingle(),
    onlineScope ? fetchOnlineDaily(supabase, viewStart, asOf) : Promise.resolve(null),
  ])
  // Without the view (null) no online money is counted anywhere, so the rows
  // read one by one and the daily views keep agreeing.
  const includeOnline = onlineDaily !== null

  // In gc mode the usage view feeds both the "sales" and "counts" roles;
  // rows carry a synthetic bucket so downstream grouping still works.
  const salesDaily: DailySaleRow[] = gcMode
    ? (salesDailyRaw as GcUsageRow[]).map(r => ({ sale_date: r.sale_date, location_id: r.location_id, bucket: 'service', net: r.net }))
    : [...(salesDailyRaw as DailySaleRow[]), ...(onlineDaily ?? [])]
  const countsDaily: DailyCountRow[] = gcMode
    ? (salesDailyRaw as GcUsageRow[]).map(r => ({ sale_date: r.sale_date, location_id: r.location_id, sale_count: r.tx_count }))
    : countsDailyRaw

  const cur = aggregateSales(curItems, mode, includeOnline)
  const curVisits = visitStats(curAppts)

  // ---- last-year figures from the daily views ----
  const lyNet = sumSales(salesDaily, lyRange)
  const lySaleCount = sumCounts(countsDaily, lyRange)
  let lyTreatments = 0, lyMissed = 0, lyNew = 0
  for (const row of apptsDaily) {
    if (inRange(row.day, lyRange)) {
      lyTreatments += row.visits
      lyMissed += row.missed
      lyNew += row.new_clients
    }
  }
  let lyClientVisits = 0
  for (const row of cvDaily) if (inRange(row.day, lyRange)) lyClientVisits += row.visits
  const lyAttempted = lyTreatments + lyMissed

  // ---- monthly drill-down series (Jan..Dec, current vs previous year) ----
  const mk = () => ({ cur: new Array<number>(12).fill(0), prev: new Array<number>(12).fill(0) })
  const mNet = mk(), mCount = mk(), mVisits = mk(), mMissed = mk(), mNew = mk(), mCV = mk()
  for (const row of cvDaily) {
    for (const [year, side] of [[curYear, 'cur'], [prevYear, 'prev']] as const) {
      const i = monthIdx(row.day, year)
      if (i >= 0) mCV[side][i] += row.visits
    }
  }
  for (const row of salesDaily) {
    let i = monthIdx(row.sale_date, curYear)
    if (i >= 0) mNet.cur[i] += Number(row.net)
    i = monthIdx(row.sale_date, prevYear)
    if (i >= 0) mNet.prev[i] += Number(row.net)
  }
  for (const row of countsDaily) {
    let i = monthIdx(row.sale_date, curYear)
    if (i >= 0) mCount.cur[i] += row.sale_count
    i = monthIdx(row.sale_date, prevYear)
    if (i >= 0) mCount.prev[i] += row.sale_count
  }
  for (const row of apptsDaily) {
    for (const [year, side] of [[curYear, 'cur'], [prevYear, 'prev']] as const) {
      const i = monthIdx(row.day, year)
      if (i < 0) continue
      mVisits[side][i] += row.visits
      mMissed[side][i] += row.missed
      mNew[side][i] += row.new_clients
    }
  }
  const ticketOf = (net: number[], count: number[]) => net.map((n, i) => (count[i] > 0 ? round2(n / count[i]) : 0))
  const rateOf = (missed: number[], visits: number[]) =>
    missed.map((mi, i) => (mi + visits[i] > 0 ? round2((100 * mi) / (mi + visits[i])) / 100 : 0))

  const monthly = {
    labels: MONTH_LABELS_ES,
    curYear,
    prevYear,
    net: { cur: nullFuture(mNet.cur.map(round2), curMonthIdx), prev: mNet.prev.map(round2) },
    avgTicket: {
      cur: nullFuture(ticketOf(mNet.cur, gcMode ? mCount.cur : mCV.cur), curMonthIdx),
      prev: ticketOf(mNet.prev, gcMode ? mCount.prev : mCV.prev),
    },
    visits: { cur: nullFuture(mCV.cur, curMonthIdx), prev: mCV.prev.map(v => v) },
    newClients: { cur: nullFuture(mNew.cur, curMonthIdx), prev: mNew.prev.map(v => v) },
    noShowRate: { cur: nullFuture(rateOf(mMissed.cur, mVisits.cur), curMonthIdx), prev: rateOf(mMissed.prev, mVisits.prev) },
  }

  // Full previous period as the "goal" (only meaningful for to-date periods)
  let goals: KpiPayload['goals'] = null
  if (period === 'mtd' || period === 'ytd') {
    const pick = (arr: number[]) =>
      period === 'mtd' ? arr[curMonthIdx] ?? 0 : arr.reduce((s, v) => s + v, 0)
    const gNet = pick(mNet.prev)
    const gCount = pick(mCount.prev)
    const gCV = pick(mCV.prev)
    const gVisits = pick(mVisits.prev)
    const gMissed = pick(mMissed.prev)
    goals = {
      net: round2(gNet),
      avgTicket: gcMode
        ? (gCount > 0 ? round2(gNet / gCount) : 0)
        : (gCV > 0 ? round2(gNet / gCV) : 0),
      visits: gCV,
      newClients: pick(mNew.prev),
      noShowRate: gVisits + gMissed > 0 ? gMissed / (gVisits + gMissed) : 0,
    }
  }
  const lyPeriodTotal = goals?.net ?? null

  // ---- ownership budget vs actuals (real monthly budgets per location) ----
  const budgetMap = MONTHLY_BUDGETS[curYear]
  let budget: KpiPayload['budget'] = null
  if (budgetMap && !gcMode) {
    const locIds = location === 'all' ? [...LOCATION_IDS] : [location]
    const monthBudget = (i: number) => locIds.reduce((sum, id) => sum + (budgetMap[id]?.[i] ?? 0), 0)
    const annual = Array.from({ length: 12 }, (_, i) => monthBudget(i)).reduce((a, b) => a + b, 0)
    const dayOfMonth = Number(asOf.slice(8, 10))
    const dim = daysInMonth(curYear, curMonthIdx + 1)

    let periodTarget: number | null = null
    let expectedToDate: number | null = null
    if (period === 'mtd') {
      periodTarget = monthBudget(curMonthIdx)
      expectedToDate = periodTarget * (dayOfMonth / dim)
    } else if (period === 'lastmonth' && Number(range.start.slice(0, 4)) === curYear) {
      periodTarget = monthBudget(Number(range.start.slice(5, 7)) - 1)
    } else if (period === 'ytd') {
      periodTarget = annual
      let cum = 0
      for (let i = 0; i < curMonthIdx; i++) cum += monthBudget(i)
      cum += monthBudget(curMonthIdx) * (dayOfMonth / dim)
      expectedToDate = cum
    }

    if (periodTarget !== null && annual > 0) {
      // YTD net per location for the split card (from the daily cash view)
      let perLocation: NonNullable<KpiPayload['budget']>['perLocation'] = null
      if (location === 'all') {
        const ytdByLoc = new Map<number, number>()
        for (const row of salesDaily) {
          if (row.sale_date >= `${curYear}-01-01`) {
            ytdByLoc.set(row.location_id, (ytdByLoc.get(row.location_id) ?? 0) + Number(row.net))
          }
        }
        perLocation = [...LOCATION_IDS].map(id => ({
          locationId: id,
          name: LOCATION_NAMES[id],
          manager: LOCATION_MANAGERS[id],
          annual: (budgetMap[id] ?? []).reduce((a, b) => a + b, 0),
          netYtd: round2(ytdByLoc.get(id) ?? 0),
        }))
      }
      budget = {
        year: curYear,
        annual,
        periodTarget: Math.round(periodTarget),
        expectedToDate: expectedToDate !== null ? Math.round(expectedToDate) : null,
        perLocation,
      }
    }
  }

  // ---- sales chart series for the selected period ----
  let series: KpiSeries
  if (period === 'today') {
    // "Ayer" — a complete day, so show all hours
    series = hourlySeries(cur, lyDayItems, 24, mode, includeOnline)
  } else if (period === 'mtd' || period === 'lastmonth') {
    series = dailySeries(salesDaily, range, lyRange, asOf)
  } else {
    series = {
      unit: 'month',
      labels: MONTH_LABELS_ES,
      current: monthly.net.cur,
      previous: monthly.net.prev,
    }
  }

  // ---- retention cohorts ----
  const inCohortMonth = (a: ApptRow, c: { start: string; end: string }) =>
    a.start_datetime.slice(0, 10) >= c.start && a.start_datetime.slice(0, 10) <= c.end
  const curCohort = cohortStats(cohortWindowAppts.filter(a => inCohortMonth(a, cohort)), cohortWindowAppts)
  const prevCohort = cohortStats(lyCohortWindowAppts.filter(a => inCohortMonth(a, lyCohort)), lyCohortWindowAppts)

  // ---- pre-booked ----
  const seenClients = new Set(curVisits.visits.filter(a => a.client_id).map(a => a.client_id as string))
  const futureClients = new Set(
    futureAppts.filter(a => !CANCELLED_STATUSES.has(a.status) && a.client_id).map(a => a.client_id as string)
  )
  let withNext = 0
  for (const c of seenClients) if (futureClients.has(c)) withNext++

  // ---- staff attribution ----
  const staffMap = new Map<string, { name: string; visits: number; hours: number; net: number }>()
  // key → therapist → minutes; multi-therapist days split the ticket
  // proportionally to each therapist's appointment time
  const apptPartsByClientDate = new Map<string, Map<string, number>>()
  for (const a of curVisits.visits) {
    const name = a.staff_name || 'Sin asignar'
    const entry = staffMap.get(name) ?? { name, visits: 0, hours: 0, net: 0 }
    entry.visits++
    entry.hours += (a.duration_min ?? 0) / 60
    staffMap.set(name, entry)
    if (a.client_id) {
      const key = `${a.client_id}|${a.start_datetime.slice(0, 10)}|${a.location_id}`
      const parts = apptPartsByClientDate.get(key) ?? new Map<string, number>()
      parts.set(name, (parts.get(name) ?? 0) + (a.duration_min ?? 60))
      apptPartsByClientDate.set(key, parts)
    }
  }
  let unassignedNet = 0
  for (const [key, net] of cur.serviceByClientDate) {
    const parts = apptPartsByClientDate.get(key)
    if (!parts || parts.size === 0) {
      unassignedNet += net
      continue
    }
    const totalMin = [...parts.values()].reduce((s, v) => s + v, 0)
    for (const [staffName, min] of parts) {
      const share = totalMin > 0 ? min / totalMin : 1 / parts.size
      const entry = staffMap.get(staffName)
      if (entry) entry.net += net * share
      else unassignedNet += net * share
    }
  }
  const ranked = [...staffMap.values()]
    .map(s => ({ ...s, hours: Math.round(s.hours * 10) / 10, net: round2(s.net) }))
    .sort((a, b) => b.net - a.net || b.visits - a.visits)
  const staff = ranked.slice(0, 10)
  // Everyone below the top 10, plus revenue with no matching appointment,
  // collapses into a single closing line so the card still sums to the total.
  const rest = ranked.slice(10)
  const restNet = rest.reduce((sum, s) => sum + s.net, 0) + unassignedNet
  if (rest.length > 0 || unassignedNet > 0.005) {
    staff.push({
      name: 'Resto del equipo',
      visits: rest.reduce((sum, s) => sum + s.visits, 0),
      hours: Math.round(rest.reduce((sum, s) => sum + s.hours, 0) * 10) / 10,
      net: round2(restNet),
    })
  }

  // ---- booking channel (website bookings record their Mindbody appointment ids) ----
  let channels: KpiPayload['channels'] = null
  const channelAppts = curAppts.filter(a => a.status !== 'Cancelled' && a.status !== 'LateCancelled')
  if (!gcMode && channelAppts.length > 0) {
    try {
      const bookingRows = await fetchAll<{ mindbody_appointment_ids: number[] | null }>((from, to) =>
        supabase
          .from('bookings')
          .select('mindbody_appointment_ids')
          // Website bookings only: staff-created appointments are ingested with
          // MB- confirmation numbers (for WhatsApp confirmations) and lifecycle
          // moves rows to completed/noshow — so filter by origin, not status.
          .not('confirmation_number', 'like', 'MB-%')
          .neq('status', 'failed')
          .gte('created_at', `${addDays(range.start, -180)}T00:00:00`)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: Array<{ mindbody_appointment_ids: number[] | null }> | null; error: { message: string } | null }>
      )
      const onlineIds = new Set<number>()
      for (const b of bookingRows) for (const id of b.mindbody_appointment_ids ?? []) onlineIds.add(id)
      const online = channelAppts.filter(a => onlineIds.has(a.id)).length
      channels = { online, direct: channelAppts.length - online }
    } catch { /* channel split is best-effort */ }
  }

  // Top 25 — the UI shows 5 and can expand
  const topServices = [...cur.serviceByName.entries()]
    .map(([name, v]) => ({ name, net: round2(v.net), count: v.count }))
    .sort((a, b) => b.net - a.net)
    .slice(0, 25)

  // Top 25 spenders: names from mb_clients, visits from the period's appointments
  const topSpenders = [...cur.byClient.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
  const clientNameById = new Map<string, string>()
  if (topSpenders.length > 0) {
    const { data: clientRows } = await supabase
      .from('mb_clients')
      .select('id,first_name,last_name')
      .in('id', topSpenders.map(([id]) => id))
    for (const c of (clientRows ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null }>) {
      const name = [c.first_name, c.last_name].filter(Boolean).join(' ').trim()
      if (name) clientNameById.set(c.id, name)
    }
  }
  // client visits = sessions (continuous block with one therapist), not appointments
  const visitsByClient = visitSessionsByClient(curVisits.visits).byClient
  const topClients = topSpenders.map(([id, net]) => ({
    name: clientNameById.get(id) ?? `Cliente ${id}`,
    visits: visitsByClient.get(id) ?? 0,
    net: round2(net),
  }))

  // ---- location split (from the daily view, current range) ----
  const locationSplit: KpiPayload['locationSplit'] =
    location === 'all' ? buildLocationSplit(salesDaily, range, cur.net) : null

  return {
    period,
    location,
    asOf,
    range,
    lyRange,
    updatedAt: (syncState.data?.updated_at as string | undefined) ?? null,
    sales: {
      net: round2(cur.net),
      lyNet: round2(lyNet),
      lyPeriodTotal,
      saleCount: cur.saleCount,
      // Avg ticket = net ÷ VISITS (spend per visit). Gift-card view keeps
      // per-redemption (visits don't apply there).
      avgTicket: gcMode
        ? (cur.saleCount > 0 ? round2(cur.net / cur.saleCount) : 0)
        : (curVisits.clientVisitCount > 0 ? round2(cur.net / curVisits.clientVisitCount) : 0),
      lyAvgTicket: gcMode
        ? (lySaleCount > 0 ? round2(lyNet / lySaleCount) : 0)
        : (lyClientVisits > 0 ? round2(lyNet / lyClientVisits) : 0),
      mix: {
        service: round2(cur.mixNet.service),
        retail: round2(cur.mixNet.retail),
        giftcard: round2(cur.mixNet.giftcard),
      },
      series,
    },
    visits: { count: curVisits.clientVisitCount, lyCount: lyClientVisits },
    treatments: { count: curVisits.visitCount, lyCount: lyTreatments },
    newClients: { count: curVisits.newClients, lyCount: lyNew },
    goals,
    budget,
    monthly,
    retention: {
      cohortMonth: cohort.label,
      cohortSize: curCohort.size,
      returned: curCohort.returned,
      rate: curCohort.rate,
      lyCohortSize: prevCohort.size,
      lyReturned: prevCohort.returned,
      lyRate: prevCohort.rate,
    },
    channels,
    prebooked: {
      clientsSeen: seenClients.size,
      withNext,
      rate: seenClients.size > 0 ? withNext / seenClients.size : null,
    },
    noShow: {
      count: curVisits.missed,
      rate: curVisits.noShowRate,
      lyRate: lyAttempted > 0 ? lyMissed / lyAttempted : null,
    },
    topServices,
    topClients,
    staff,
    locationSplit,
  }
}
