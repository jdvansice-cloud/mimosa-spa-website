import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, seedServiceOrder, world } from '@/lib/testing/orderPipelineWorld'

// The invoicing cron's retry pass: the real route and the real invoice step
// against an in-memory database (lib/testing/orderPipelineWorld.ts). The
// invoicing provider authorizes whatever it is sent and keeps it.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/giftshop/fulfillment', async () => (await import('@/lib/testing/orderPipelineWorld')).fulfillmentModule)
vi.mock('@/lib/orders/orderReceipt', async () => (await import('@/lib/testing/orderPipelineWorld')).orderReceiptModule)
vi.mock('@/lib/booking/mindbody', async () => ({
  ...(await import('@/lib/testing/orderPipelineWorld')).mindbodyModule,
  getClientTaxIds: async () => ({ ruc: null, dv: null, isCompany: false }),
}))
vi.mock('@/lib/print/queue', () => ({
  enqueueCafePrint: async () => ({ ok: true, skipped: true, reason: 'pedido en línea (CAFE por correo)' }),
}))
const provider = vi.hoisted(() => ({ documents: [] as unknown[] }))
vi.mock('@/lib/efactura/pac', async (original) => ({
  ...(await original<typeof import('@/lib/efactura/pac')>()),
  emitInvoice: async (_config: unknown, document: unknown) => {
    provider.documents.push(document)
    return { autorizada: true, cufe: 'FE0120000000000-CUFE', invoice: '0000000123', raw: {}, httpStatus: 200 }
  },
}))

import { GET } from './route'

const invoices = () => world.tables.electronic_invoices
const firstDocument = () => invoices().find((i) => i.id === 'inv1')!

/**
 * A $100 massage, charged, sold and finished, with one document that did not
 * end as an invoice. That document is all that is left to say the order is
 * owed one: the cron's first pass looks at unfinished orders only.
 */
const finishedWithADocument = (document: Record<string, unknown>) => {
  seedServiceOrder(
    {
      status: 'fulfilled', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z',
      fulfilled_at: '2026-12-02T20:31:09.000Z', mindbody_sale_id: 9001, posting_attempts: 1,
    },
    { status: 'captured', tilopay_tpt: '6590905' }
  )
  world.tables.efactura_config = [{
    location_id: 0, api_key: 'test-key', environment: 'test', punto_facturacion: '001', codigo_sucursal: '0002',
    label: 'Mimosa Online', default_cpbs_code_short: null, enabled: true,
  }]
  world.tables.electronic_invoices = [{
    id: 'inv1', order_id: 'o1', location_id: 1, codigo_sucursal: '0002', doc_type: '01', environment: 'test',
    referenced_cufe: null, attempts: 1, cufe: null, error: null,
    created_at: '2026-12-02T20:31:06.000Z', updated_at: '2026-12-02T20:31:07.000Z',
    ...document,
  }]
}
/** The DGI said no to the invoice. */
const rejected = { status: 'rejected', error: '10103: Campo codigoInternoItem no debe superar los 20 caracteres' }
/** The run that was issuing the invoice died before it recorded an answer, days ago. */
const stoppedMidway = { status: 'emitting' }

const runCron = async () => {
  const response = await GET(new NextRequest('https://mimosa.example/api/cron/efactura', {
    headers: { authorization: 'Bearer cron-secret' },
  }))
  return response.json()
}

/** What can stop a retry before it has a new document row. */
const stops: Array<[string, () => void]> = [
  ['the order could not be read', () => { world.rowReadsAnswered.orders = [false] }],
  ['the invoicing set-up could not be read', () => { world.rowReadsAnswered.efactura_config = [false] }],
  ['the new document\'s row could not be written', () => { world.insertsTaken.electronic_invoices = [false] }],
]

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  provider.documents = []
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  errors.mockRestore()
})

describe.each([
  ['a rejected invoice', rejected],
  ['an invoice whose issuing stopped midway', stoppedMidway],
])('the invoicing cron and %s', (_which, document) => {
  it('issues the document again and retires the old one', async () => {
    finishedWithADocument(document)

    expect(await runCron()).toMatchObject({ retried: 1, failed: 0 })

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['cancelled', 'authorized'])
  })

  // An order that finished while its invoice could not be issued says so, and
  // the admin list counts it until its invoice exists. Nothing but another run
  // of the order used to clear that, so an order the cron had invoiced since
  // went on asking for attention.
  it('no longer says "invoice failed" on the order once its invoice is issued', async () => {
    finishedWithADocument(document)
    Object.assign(world.tables.orders[0], { failure_code: 'invoice_failed', failure_detail: 'rechazada' })

    await runCron()

    expect(invoices().map((i) => i.status)).toEqual(['cancelled', 'authorized'])
    expect(world.tables.orders[0]).toMatchObject({ status: 'fulfilled', failure_code: null, failure_detail: null })
  })

  // Five attempts, then the document waits for a person. An order that cannot
  // be invoiced as it is gets no new document row, so the old one takes the count.
  it('keeps the old document and counts the attempt when the order\'s payments do not cover it', async () => {
    finishedWithADocument(document)
    world.tables.order_payments[0].amount_cents = 4000

    expect(await runCron()).toMatchObject({ retried: 1, failed: 1 })

    expect(provider.documents).toEqual([])
    expect(invoices()).toHaveLength(1)
    expect(firstDocument()).toMatchObject({ status: 'rejected', attempts: 2 })
  })

  // The cron used to retire the old document first and issue after. A retry
  // that stopped before it had a new document left nothing to retry from, and
  // a finished order is not looked at again: its invoice was never issued.
  describe.each(stops)('when %s', (_what, lose) => {
    it('keeps the old document for the next pass', async () => {
      finishedWithADocument(document)
      lose()

      expect(await runCron()).toMatchObject({ retried: 1, failed: 1 })

      expect(provider.documents).toEqual([])
      expect(invoices()).toHaveLength(1)
      // Nothing was asked of the provider: not one of the five attempts a document gets.
      expect(firstDocument()).toMatchObject({ status: 'rejected', attempts: 1 })
    })

    it('issues the document on the next pass', async () => {
      finishedWithADocument(document)
      lose()
      await runCron()

      expect(await runCron()).toMatchObject({ retried: 1, failed: 0 })

      expect(provider.documents).toHaveLength(1)
      expect(invoices().map((i) => i.status)).toEqual(['cancelled', 'authorized'])
    })
  })
})
