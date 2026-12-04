import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, seedServiceOrder, world } from '@/lib/testing/orderPipelineWorld'

// "Reintentar" on /admin/facturas: the real route and the real invoice step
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
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => ({ email: 'recepcion@example.com' }) }))
const provider = vi.hoisted(() => ({ documents: [] as unknown[] }))
vi.mock('@/lib/efactura/pac', async (original) => ({
  ...(await original<typeof import('@/lib/efactura/pac')>()),
  emitInvoice: async (_config: unknown, document: unknown) => {
    provider.documents.push(document)
    return { autorizada: true, cufe: 'FE0120000000000-CUFE', invoice: '0000000123', raw: {}, httpStatus: 200 }
  },
}))

import { POST } from './route'

const invoices = () => world.tables.electronic_invoices
const rejectedOne = () => invoices().find((i) => i.id === 'inv1')!

/**
 * A $100 massage, charged, sold and finished, whose invoice the DGI rejected.
 * The rejected document is all that is left to say the order is owed one: the
 * invoicing cron looks for unfinished orders and for rejected documents.
 */
const finishedWithARejectedInvoice = () => {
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
    status: 'rejected', error: '10103: Campo codigoInternoItem no debe superar los 20 caracteres',
    referenced_cufe: null, attempts: 1, cufe: null,
    created_at: '2026-12-02T20:31:06.000Z', updated_at: '2026-12-02T20:31:07.000Z',
  }]
}

/** Staff press "Reintentar" on the rejected document. */
const retry = () =>
  POST(new NextRequest('https://mimosa.example/api/admin/facturas', {
    method: 'POST',
    body: JSON.stringify({ action: 'retry', invoiceId: 'inv1' }),
  }))

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  provider.documents = []
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => errors.mockRestore())

describe('"Reintentar" on a rejected invoice', () => {
  it('issues the document again and retires the rejected one', async () => {
    finishedWithARejectedInvoice()

    expect((await retry()).status).toBe(200)

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['cancelled', 'authorized'])
  })

  // The retry used to retire the rejected document first and issue after. A
  // retry that stopped before it had a new document left the order with
  // nothing: no document to press "Reintentar" on, none for the cron to retry,
  // and a finished order is not looked at again.
  describe.each<[string, () => void]>([
    ['the order could not be read', () => { world.rowReadsAnswered.orders = [false] }],
    ['the invoicing set-up could not be read', () => { world.rowReadsAnswered.efactura_config = [false] }],
    ['the new document\'s row could not be written', () => { world.insertsTaken.electronic_invoices = [false] }],
  ])('when %s', (_what, lose) => {
    it('keeps the rejected document, so it can be retried', async () => {
      finishedWithARejectedInvoice()
      lose()

      expect((await retry()).status).toBe(502)

      expect(provider.documents).toEqual([])
      expect(invoices()).toHaveLength(1)
      expect(rejectedOne()).toMatchObject({ status: 'rejected' })
    })

    it('issues the document when pressed again', async () => {
      finishedWithARejectedInvoice()
      lose()
      await retry()

      expect((await retry()).status).toBe(200)

      expect(provider.documents).toHaveLength(1)
      expect(invoices().map((i) => i.status)).toEqual(['cancelled', 'authorized'])
    })
  })
})
