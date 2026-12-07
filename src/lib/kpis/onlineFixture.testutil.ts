// Test data shared by the dashboard and sales report tests: one day at the two
// spas plus the shop's first two online gift cards.
//
//   6 Dec 2026   Costa del Este   desk   service $100, gift card $30
//                San Francisco    desk   service $60
//                (filed under San Francisco by Mindbody) online gift cards $50 and $84.53
//   Dec 2025     Costa del Este   desk   service $80 (the 2nd), online $20 (the 3rd)
//
// So: Costa del Este 130, San Francisco 60, Online 134.53, all together 324.53.
import type { FakeTable } from './fakeSupabase.testutil'

export const DAY = '2026-12-06'
/** Noon in Panama on the day after DAY: the dashboard then counts through DAY. */
export const NOW = new Date('2026-12-07T17:00:00Z')

const web = (amount: number) => [{ type: 'Visa/MC Web', amount }]

const SALES = [
  { id: 1, hour: '10', location_id: 1, payments: [{ type: 'Visa/MC', amount: 107 }], comp_paid: 0, total_paid: 107 },
  { id: 2, hour: '11', location_id: 2, payments: [{ type: 'Efectivo', amount: 64.2 }], comp_paid: 0, total_paid: 64.2 },
  { id: 3, hour: '12', location_id: 1, payments: [{ type: 'Visa/MC', amount: 30 }], comp_paid: 0, total_paid: 30 },
  { id: 4, hour: '15', location_id: 2, payments: web(50), comp_paid: 50, total_paid: 50 },
  { id: 5, hour: '15', location_id: 2, payments: web(84.53), comp_paid: 84.53, total_paid: 84.53 },
].map(s => ({
  id: s.id,
  sale_date: DAY,
  sale_datetime: `${DAY}T${s.hour}:00:00`,
  location_id: s.location_id,
  client_id: `c${s.id}`,
  payment_types: s.payments.map(p => p.type),
  payments: s.payments,
  gc_paid: 0,
  comp_paid: s.comp_paid,
  total_paid: s.total_paid,
}))

const ITEMS = [
  { sale_id: 1, description: 'Masaje Relajante', bucket: 'service', net_amount: 100 },
  { sale_id: 2, description: 'Facial', bucket: 'service', net_amount: 60 },
  { sale_id: 3, description: 'Gift Card $30', bucket: 'giftcard', net_amount: 30 },
  { sale_id: 4, description: 'Gift Card $50', bucket: 'giftcard', net_amount: 50 },
  { sale_id: 5, description: 'Mimosa Gift Card', bucket: 'giftcard', net_amount: 84.53 },
].map(i => ({ ...i, line_no: 1, returned: false, quantity: 1, sale: SALES.find(s => s.id === i.sale_id)! }))

/** The tables and views the KPI readers ask for. `onlineView: false` = the migration has not been run. */
export function onlineFixture(opts: { onlineView?: boolean } = {}): Record<string, FakeTable> {
  return {
    mb_sales: SALES,
    mb_sale_items: ITEMS,
    kpi_daily_sales_cash: [
      { sale_date: '2025-12-02', location_id: 1, bucket: 'service', net: 80 },
      { sale_date: DAY, location_id: 1, bucket: 'giftcard', net: 30 },
      { sale_date: DAY, location_id: 1, bucket: 'service', net: 100 },
      // the cash view gives an online sale $0 under the spa Mindbody filed it at
      { sale_date: DAY, location_id: 2, bucket: 'giftcard', net: 0 },
      { sale_date: DAY, location_id: 2, bucket: 'service', net: 60 },
    ],
    kpi_daily_sale_counts: [
      { sale_date: DAY, location_id: 1, sale_count: 2 },
      { sale_date: DAY, location_id: 2, sale_count: 3 },
    ],
    kpi_daily_gc_usage: [],
    kpi_daily_appointments: [],
    kpi_daily_client_visits: [],
    mb_appointments: [],
    ...(opts.onlineView === false
      ? {}
      : {
          kpi_daily_sales_online: [
            { sale_date: '2025-12-03', location_id: -1, bucket: 'giftcard', net: 20 },
            { sale_date: DAY, location_id: -1, bucket: 'giftcard', net: 134.53 },
          ],
        }),
  }
}
