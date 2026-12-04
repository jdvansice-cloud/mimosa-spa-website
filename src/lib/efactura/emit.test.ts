import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  bookRoute, resetWorld, seedGiftCardOrder, seedServiceOrder, world,
} from '@/lib/testing/orderPipelineWorld'

// The real invoice step, alone and inside the real pipeline, against an
// in-memory database (see lib/testing/orderPipelineWorld.ts). The invoicing
// provider authorizes whatever it is sent and keeps it, so a test can tell
// whether a fiscal document was asked for.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/giftshop/fulfillment', async () => (await import('@/lib/testing/orderPipelineWorld')).fulfillmentModule)
vi.mock('@/lib/orders/orderReceipt', async () => (await import('@/lib/testing/orderPipelineWorld')).orderReceiptModule)
vi.mock('@/lib/booking/mindbody', async () => ({
  ...(await import('@/lib/testing/orderPipelineWorld')).mindbodyModule,
  // The buyer's Mindbody profile carries no RUC: invoiced as consumidor final.
  getClientTaxIds: async () => ({ ruc: null, dv: null, isCompany: false }),
}))
vi.mock('@/lib/print/queue', () => ({
  enqueueCafePrint: async () => ({ ok: true, skipped: true, reason: 'pedido en línea (CAFE por correo)' }),
}))
const provider = vi.hoisted(() => ({ documents: [] as unknown[] }))
vi.mock('./pac', async (original) => ({
  ...(await original<typeof import('./pac')>()),
  emitInvoice: async (_config: unknown, document: unknown) => {
    provider.documents.push(document)
    return { autorizada: true, cufe: 'FE0120000000000-CUFE', invoice: '0000000123', raw: {}, httpStatus: 200 }
  },
}))

import { createClient } from '@supabase/supabase-js'
import { emitCreditNoteForOrder, emitInvoiceForOrder } from './emit'
import { runPaidOrderPipeline } from '@/lib/orders/pipeline'

const database = () => createClient('', '')
const order = () => world.tables.orders[0]
const invoices = () => world.tables.electronic_invoices ?? []

/** A $100 massage, booked and charged, with its invoice and its sale still to come. */
const chargedTreatment = () => {
  seedServiceOrder(
    { status: 'captured', booked_at: '2026-12-02T20:31:00.000Z', captured_at: '2026-12-02T20:31:05.000Z' },
    { status: 'captured', tilopay_tpt: '6590905' }
  )
  invoicingIsSetUp()
}
/** The "Mimosa Online" branch every web order is invoiced under. */
const invoicingIsSetUp = () => {
  world.tables.efactura_config = [{
    location_id: 0, api_key: 'test-key', environment: 'test', punto_facturacion: '001', codigo_sucursal: '0002',
    label: 'Mimosa Online', default_cpbs_code_short: null, enabled: true,
  }]
  world.tables.electronic_invoices = []
}

type Part = 'orders' | 'order_items' | 'order_payments'
/** The `nth` time the order is read from now on, this part of it is not answered. */
const notAnswered = (part: Part, nth = 1) => {
  const answers = [...Array<boolean>(nth - 1).fill(true), false]
  if (part === 'orders') world.rowReadsAnswered.orders = answers
  else world.listReadsAnswered[part] = answers
}

const NOT_READ = /could not be read/

let errors: ReturnType<typeof vi.spyOn>
let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  provider.documents = []
  vi.stubGlobal('fetch', bookRoute)
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  errors.mockRestore()
  log.mockRestore()
})

describe('emitInvoiceForOrder', () => {
  it('invoices a treatment order that was read, once', async () => {
    chargedTreatment()

    expect(await emitInvoiceForOrder('o1', { supabase: database() })).toMatchObject({ ok: true, cufe: 'FE0120000000000-CUFE' })

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['authorized'])
  })

  it('leaves a failure that is not the invoice\'s on the order', async () => {
    chargedTreatment()
    Object.assign(order(), { status: 'posted', failure_code: 'posting_failed', failure_detail: 'gc child insert failed' })

    await emitInvoiceForOrder('o1', { supabase: database() })

    expect(order()).toMatchObject({ status: 'invoiced', failure_code: 'posting_failed', failure_detail: 'gc child insert failed' })
  })

  it('skips an order that was read and holds gift cards only: they get a receipt, not an invoice', async () => {
    seedGiftCardOrder({ status: 'captured', captured_at: '2026-12-02T20:31:00.000Z' }, { status: 'captured' })
    invoicingIsSetUp()

    expect(await emitInvoiceForOrder('o1', { supabase: database() })).toMatchObject({ ok: true, skipped: true })

    expect(provider.documents).toEqual([])
  })

  // What each part used to be taken for when it was not answered: "Order not
  // found", an order with no treatment to invoice (skipped, as if done), and
  // payments that do not cover the treatments.
  it.each<Part>(['orders', 'order_items', 'order_payments'])(
    'answers that the order could not be read (%s), and asks for no document',
    async (part) => {
      chargedTreatment()
      notAnswered(part)

      const outcome = await emitInvoiceForOrder('o1', { supabase: database() }).then((o) => o, (e: unknown) => e)

      expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(NOT_READ) })
      expect(provider.documents).toEqual([])
      expect(invoices()).toEqual([])
    }
  )

  // "Not set up" is an answer, and an order invoiced under no set-up is done.
  // A read that was not answered used to pass for it.
  it('answers that the invoicing set-up could not be read, instead of "not set up"', async () => {
    chargedTreatment()
    world.rowReadsAnswered.efactura_config = [false]

    const outcome = await emitInvoiceForOrder('o1', { supabase: database() })

    expect(outcome).toMatchObject({ ok: false, unanswered: true, error: expect.stringMatching(NOT_READ) })
    expect(provider.documents).toEqual([])
    expect(invoices()).toEqual([])
  })

  // Web orders are invoiced under "Mimosa Online", and under the spa's own
  // branch only when the online one does not exist. The spa's branch invoices
  // its counter sales, so it is set up too.
  it('does not invoice under the spa\'s own branch when the online one could not be read', async () => {
    chargedTreatment()
    world.tables.efactura_config.push({
      location_id: 1, api_key: 'test-key-cde', environment: 'test', punto_facturacion: '001', codigo_sucursal: '0000',
      label: 'Costa del Este', default_cpbs_code_short: null, enabled: true,
    })
    world.rowReadsAnswered.efactura_config = [false]

    const outcome = await emitInvoiceForOrder('o1', { supabase: database() })

    expect(provider.documents).toEqual([])
    expect(invoices()).toEqual([])
    expect(outcome).toMatchObject({ ok: false, unanswered: true })
  })

  // The row is what the provider's answer is recorded on. With no row, a
  // document it authorized exists at the DGI and nothing here says so. The
  // database also refuses the row when the order already has a document being
  // issued (one active invoice per order).
  it('asks the provider for nothing when the document\'s row could not be written', async () => {
    chargedTreatment()
    world.writesTaken.electronic_invoices = [false]

    const outcome = await emitInvoiceForOrder('o1', { supabase: database() })

    expect(provider.documents).toEqual([])
    expect(invoices()).toEqual([])
    expect(outcome).toMatchObject({ ok: false, unanswered: true, error: expect.stringMatching(/could not be written/) })
  })

  // Once the provider has authorized the document, the write that says so is
  // the only record of it here. Left as "being issued", the document is taken
  // by the invoicing cron for one that stopped midway, and five minutes later
  // the provider is asked for another.
  it('records an authorized document when the first write of it is not taken', async () => {
    chargedTreatment()
    world.writesTaken.electronic_invoices = [true, false]

    expect(await emitInvoiceForOrder('o1', { supabase: database() })).toMatchObject({ ok: true, cufe: 'FE0120000000000-CUFE' })

    expect(provider.documents).toHaveLength(1)
    expect(invoices()).toMatchObject([{ status: 'authorized', cufe: 'FE0120000000000-CUFE', numero_documento: '0000000123' }])
  })

  it('raises an alarm naming the document when its authorization cannot be recorded at all', async () => {
    chargedTreatment()
    world.writesTaken.electronic_invoices = [true, false, false, false]

    expect(await emitInvoiceForOrder('o1', { supabase: database() })).toMatchObject({ ok: true, cufe: 'FE0120000000000-CUFE' })

    expect(invoices()).toMatchObject([{ status: 'emitting' }])
    const said = errors.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n')
    expect(said).toMatch(/ALARM/)
    expect(said).toContain('FE0120000000000-CUFE')
    expect(said).toContain('MO-0004AB')
  })

  // The step is reached again for an order that already has its invoice: by the
  // run, when the cron resumes an order or staff press "Reintentar", and by the
  // invoicing cron for an order whose own row was not marked. Its look-up of
  // that invoice is all that stands between the order and a second fiscal
  // document, which cannot be taken back.
  it('asks for no second document when its look-up of the order\'s invoice is not answered', async () => {
    chargedTreatment()
    await emitInvoiceForOrder('o1', { supabase: database() })
    world.rowReadsAnswered.electronic_invoices = [false]

    const outcome = await emitInvoiceForOrder('o1', { supabase: database() })

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['authorized'])
    expect(outcome).toMatchObject({ ok: false, unanswered: true, error: expect.stringMatching(NOT_READ) })
  })
})

// The refund action issues the credit note after the money has gone back, and
// tells staff what is left to do by hand from what this answers.
describe('emitCreditNoteForOrder', () => {
  it('answers that the order could not be read, instead of "nothing to credit"', async () => {
    chargedTreatment()
    notAnswered('order_items')

    const outcome = await emitCreditNoteForOrder('o1', database()).then((o) => o, (e: unknown) => e)

    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(NOT_READ) })
    expect(provider.documents).toEqual([])
  })

  /** What the provider was sent, as text: enough to tell whether a document names another. */
  const sent = (n: number) => JSON.stringify(provider.documents[n])

  it('names the invoice it credits', async () => {
    chargedTreatment()
    await emitInvoiceForOrder('o1', { supabase: database() })

    expect(await emitCreditNoteForOrder('o1', database())).toMatchObject({ ok: true })

    expect(provider.documents).toHaveLength(2)
    expect(sent(1)).toContain('"cufeReferenciado":"FE0120000000000-CUFE"')
    expect(invoices().map((i) => [i.doc_type, i.referenced_cufe])).toEqual([['01', null], ['04', 'FE0120000000000-CUFE']])
  })

  // Not answered, the look-up of the invoice read as "this order was never
  // invoiced", and the note went out naming no invoice. A credit note cannot
  // be taken back either, and every retry of it carries the same empty
  // reference forward.
  it('asks for no credit note when the invoice it credits could not be looked up', async () => {
    chargedTreatment()
    await emitInvoiceForOrder('o1', { supabase: database() })
    world.rowReadsAnswered.electronic_invoices = [false]

    const outcome = await emitCreditNoteForOrder('o1', database())

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.doc_type)).toEqual(['01'])
    expect(outcome).toMatchObject({ ok: false, unanswered: true, error: expect.stringMatching(NOT_READ) })
  })
})

// The run reads the order for its invoice like it does for every other step.
// Left to the invoice step, a read that was not answered passed for an invoice
// that failed, or for an order with nothing to invoice. The invoice never holds
// the sale back, so the sale was posted, the order finished without its
// invoice, and nothing looks at a finished order again.
describe.each<Part>(['orders', 'order_items', 'order_payments'])(
  'a paid treatment the database did not answer for (%s) when its invoice is due',
  (part) => {
    /** The run, answered with what it returned or with what it threw. */
    const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example').then((outcome) => outcome, (e: unknown) => e)
    // The run reads the order at its start and before Mindbody's total check; the read for the invoice is the third.
    const FOR_THE_INVOICE = 3

    it('is not sold or finished without its invoice: the run stops there', async () => {
      chargedTreatment()
      notAnswered(part, FOR_THE_INVOICE)

      const outcome = await run()

      expect(provider.documents).toEqual([])
      expect(world.calls).not.toContain('mindbody:sale')
      expect(order()).toMatchObject({ status: 'captured', mindbody_sale_id: null, failure_code: null })
      expect(String(outcome)).toMatch(NOT_READ)
    })

    it('is invoiced and sold by the next run, once each', async () => {
      chargedTreatment()
      notAnswered(part, FOR_THE_INVOICE)
      await run()

      expect(await run()).toEqual({ ok: true })

      expect(provider.documents).toHaveLength(1)
      expect(invoices().map((i) => i.status)).toEqual(['authorized'])
      expect(world.calls.filter((c) => c === 'mindbody:sale')).toHaveLength(1)
      expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, failure_code: null })
    })
  }
)

// The run died between the invoice and the sale, and the cron runs the order
// again. Counted as "no invoice yet", a look-up that was not answered had the
// provider asked for a second document for the same order.
describe('an invoiced treatment run again when the look-up of its invoice is not answered', () => {
  const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example').then((outcome) => outcome, (e: unknown) => e)
  const invoicedAndNotSold = async () => {
    chargedTreatment()
    await emitInvoiceForOrder('o1', { supabase: database() })
    world.rowReadsAnswered.electronic_invoices = [false]
  }

  it('is not invoiced a second time, and is not sold: the run stops there', async () => {
    await invoicedAndNotSold()

    const outcome = await run()

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['authorized'])
    expect(world.calls).not.toContain('mindbody:sale')
    expect(order()).toMatchObject({ status: 'invoiced', mindbody_sale_id: null, failure_code: null })
    expect(String(outcome)).toMatch(NOT_READ)
  })

  it('is sold by the next run under the invoice it has', async () => {
    await invoicedAndNotSold()
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(provider.documents).toHaveLength(1)
    expect(world.calls.filter((c) => c === 'mindbody:sale')).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, failure_code: null })
  })
})

// On its first run the invoice step reads the invoicing set-up and writes the
// document's row before it asks the provider. Not answered, the read passed
// for "invoicing is not set up", which is an order with nothing left to
// invoice: it was sold and finished without its invoice, with no document row
// and no failure on it. A row that was not written did not stop the step: the
// provider was asked, its document was recorded nowhere, and the order was
// sold and finished as one whose invoice had failed.
describe.each<[string, () => void]>([
  ['the invoicing set-up is not read', () => { world.rowReadsAnswered.efactura_config = [false] }],
  ['the document\'s row is not written', () => { world.writesTaken.electronic_invoices = [false] }],
])('a paid treatment when %s', (_what, lose) => {
  const run = () => runPaidOrderPipeline('o1', 'https://mimosa.example').then((outcome) => outcome, (e: unknown) => e)

  it('is not sold or finished without its invoice: the run stops there', async () => {
    chargedTreatment()
    lose()

    const outcome = await run()

    expect(provider.documents).toEqual([])
    expect(world.calls).not.toContain('mindbody:sale')
    expect(order()).toMatchObject({ status: 'captured', mindbody_sale_id: null, failure_code: null })
    expect(String(outcome)).toMatch(/could not be (read|written)/)
  })

  it('is invoiced and sold by the next run, once each', async () => {
    chargedTreatment()
    lose()
    await run()

    expect(await run()).toEqual({ ok: true })

    expect(provider.documents).toHaveLength(1)
    expect(invoices().map((i) => i.status)).toEqual(['authorized'])
    expect(world.calls.filter((c) => c === 'mindbody:sale')).toHaveLength(1)
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_sale_id: 9001, failure_code: null })
  })
})
