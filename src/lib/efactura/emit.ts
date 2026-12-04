import type { SupabaseClient } from '@supabase/supabase-js'
import { buildInvoiceRequest } from './buildInvoice'
import { DOC_TYPE_FACTURA, DOC_TYPE_NOTA_CREDITO_REF } from './constants'
import { ONLINE_CHANNEL_ID, emitInvoice, readEfacturaConfig, type EfacturaConfig } from './pac'
import type { InvoiceLineInput, InvoicePaymentInput } from './types'
import { loadOrder, ordersAdminClient, type LoadedOrder } from '@/lib/orders/pipeline'
import { getClientTaxIds } from '@/lib/booking/mindbody'

/**
 * Emits the electronic invoice for a paid order.
 *
 * Scope rule (accountant, Aug 2026): the factura carries SERVICE lines only.
 * A gift-card purchase is stored value — it gets a sales receipt, not a
 * factura — so a mixed order produces one invoice for the services and the
 * gift card simply doesn't appear on it. An order with no service lines is
 * skipped entirely rather than invoiced for $0.
 *
 * Gift cards used as PAYMENT are the mirror image: they show up in
 * grupoFormasPago as forma 07, which is exactly when the DGI expects the
 * factura for previously-sold stored value.
 */

/**
 * Does this PAC rejection point at the receptor's RUC/DV rather than at the
 * document itself? Those are the only ones worth retrying as consumidor final
 * — a total mismatch or a bad item code would fail again either way.
 */
function isTaxIdRejection(msg: string | undefined): boolean {
  if (!msg) return false
  const m = msg.toLowerCase()
  return (
    m.includes('ruc') ||
    m.includes('digito verificador') ||
    m.includes('dígito verificador') ||
    m.includes('receptor') ||
    m.includes('contribuyente')
  )
}

export type EmitOutcome =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; skipped?: false; invoiceId: string; cufe: string }
  | {
      ok: false
      invoiceId?: string
      error: string
      /**
       * The database did not answer inside this step, so the provider was asked
       * for nothing: the order's documents are as they were, and nothing here
       * says whether it has its invoice. Not a document that failed.
       */
      unanswered?: true
    }

/** How many times the write that records an authorized document is tried. */
const RECORD_ATTEMPTS = 3

/** The database did not answer: the provider is asked for nothing (see EmitOutcome.unanswered). */
const notAnswered = (what: string, error: { message: string }): EmitOutcome =>
  ({ ok: false, unanswered: true, error: `${what}: ${error.message}` })

export async function emitInvoiceForOrder(
  orderId: string,
  opts: {
    docType?: string
    referencedCufe?: string
    supabase?: SupabaseClient
    /** The order as the caller has just read it: it is not read again here. */
    loaded?: LoadedOrder
  } = {}
): Promise<EmitOutcome> {
  const supabase = opts.supabase ?? ordersAdminClient()
  // An order the database did not answer for is a document that failed, said
  // as such. The callers that read it here act on the answer: the refund has
  // already sent the money back when it asks for the credit note, and tells
  // staff to check the note from what comes back.
  let loaded: LoadedOrder | null
  try {
    loaded = opts.loaded ?? (await loadOrder(supabase, orderId))
  } catch (e) {
    return { ok: false, unanswered: true, error: e instanceof Error ? e.message : 'order could not be read' }
  }
  if (!loaded) return { ok: false, error: 'Order not found' }

  const { order, items, payments } = loaded
  const docType = opts.docType ?? DOC_TYPE_FACTURA
  const isCredit = docType !== DOC_TYPE_FACTURA

  // Web orders invoice under the "Mimosa Online" sucursal (0002) regardless of
  // which spa delivers the service, so online revenue is identifiable in DGI
  // reporting. Falls back to the service location if the online row is absent.
  //
  // A set-up that could not be read is neither "not set up" (the order would
  // be skipped as done) nor a reason to fall back: the spa's own branch
  // invoices its counter sales, and a web order would go out under it.
  let config: EfacturaConfig | null
  try {
    config =
      (await readEfacturaConfig(supabase, ONLINE_CHANNEL_ID)) ??
      (await readEfacturaConfig(supabase, order.location_id))
  } catch (e) {
    return { ok: false, unanswered: true, error: e instanceof Error ? e.message : 'the invoicing set-up could not be read' }
  }
  if (!config) return { ok: true, skipped: true, reason: 'efactura no configurada' }

  // Service lines only — gift cards are stored value, never invoiced at sale.
  const serviceItems = items.filter(i => i.item_type === 'service')
  if (serviceItems.length === 0) {
    return { ok: true, skipped: true, reason: 'orden sin servicios (solo gift cards)' }
  }

  // One active factura per order (the DB partial unique index is the backstop).
  if (!isCredit) {
    const { data: existing, error: existingNotRead } = await supabase
      .from('electronic_invoices')
      .select('id, cufe, status')
      .eq('order_id', orderId)
      .eq('doc_type', DOC_TYPE_FACTURA)
      .in('status', ['authorized', 'emitting'])
      .maybeSingle()
    // Not answered is not "no invoice yet": the order may have one, and a
    // second fiscal document for it cannot be taken back.
    if (existingNotRead) return notAnswered(`the invoice of order ${orderId} could not be read`, existingNotRead)
    if (existing?.status === 'authorized' && existing.cufe) {
      return { ok: true, invoiceId: existing.id, cufe: existing.cufe }
    }
  }

  const lines: InvoiceLineInput[] = serviceItems.map(i => ({
    description: i.name_es,
    code: i.mindbody_session_type_id ? `SVC${i.mindbody_session_type_id}` : 'SERVICIO',
    quantity: i.quantity,
    inclusiveCents: i.total_cents,
    discountCents: i.discount_cents,
    taxRateCode: i.tax_rate_code,
  }))

  // The invoice covers the services only, so the tenders must add up to the
  // service total — allocate each payment against it in order (gift card
  // first, then card), which mirrors how the money was actually applied.
  const serviceTotalCents = lines.reduce((s, l) => s + l.inclusiveCents, 0)
  const invoicePayments: InvoicePaymentInput[] = []
  let remaining = serviceTotalCents
  const ordered = [...payments].sort((a) => (a.kind === 'gift_card' ? -1 : 1))
  for (const p of ordered) {
    if (remaining <= 0) break
    const applied = Math.min(p.amount_cents, remaining)
    if (applied <= 0) continue
    invoicePayments.push({
      tender: p.kind === 'gift_card' ? 'gift card' : p.mindbody_tender || 'tarjeta',
      amountCents: applied,
    })
    remaining -= applied
  }
  if (remaining > 0) {
    // Services partly paid by something we didn't record — refuse rather than
    // emit a document whose payments don't cover it.
    return { ok: false, error: `Pagos insuficientes para facturar: faltan ${remaining} centavos` }
  }

  // Receptor identity: a client whose Mindbody profile carries a RUC is a
  // contribuyente (01), not consumidor final (02) — RUC alone = natural
  // person, RUC + DV = company. Absent or DGI-rejected, we fall back to 02.
  const tax = order.mindbody_client_id
    ? await getClientTaxIds(order.mindbody_client_id)
    : { ruc: null, dv: null, isCompany: false }

  const buildPayload = (useTaxId: boolean) =>
    buildInvoiceRequest({
      lines,
      payments: invoicePayments,
      customer: {
        name: order.buyer_name,
        email: order.buyer_email,
        phone: order.buyer_phone,
        ...(useTaxId && tax.ruc
          ? { ruc: tax.ruc, dv: tax.dv, isCompany: tax.isCompany }
          : {}),
      },
      puntoFacturacion: config.punto_facturacion,
      codigoSucursal: config.codigo_sucursal,
      docType,
      referencedCufe: opts.referencedCufe,
      cpbsShortDefault: config.default_cpbs_code_short,
    })

  let invoiceRow: { id: string } | null = null
  try {
    let usingTaxId = !!tax.ruc
    let payload = buildPayload(usingTaxId)

    const { data: created, error: rowNotWritten } = await supabase
      .from('electronic_invoices')
      .insert({
        order_id: orderId,
        location_id: order.location_id,
        codigo_sucursal: config.codigo_sucursal,
        doc_type: docType,
        environment: config.environment,
        status: 'emitting',
        referenced_cufe: opts.referencedCufe ?? null,
        request_payload: payload,
        attempts: 1,
      })
      .select('id')
      .single()
    // The provider is asked only once there is a row to record its answer on.
    // Without one, a document it authorizes exists at the DGI with nothing
    // here that says so, and the next run asks for another. The database also
    // refuses the row when the order already has a document being issued (one
    // active invoice per order), which is the same answer: not now.
    if (rowNotWritten || !created) {
      return notAnswered(
        `the document row of order ${orderId} could not be written`,
        rowNotWritten ?? { message: 'no row came back' }
      )
    }
    invoiceRow = created

    let result = await emitInvoice(config, payload)

    // The DGI validates RUC/DV against its own registry. A bad number must not
    // cost the customer their invoice, so re-emit once as consumidor final.
    if (!result.autorizada && usingTaxId && isTaxIdRejection(result.error)) {
      console.warn(
        `RUC ${tax.ruc} rejected by the DGI (${result.error}) — re-emitting as consumidor final`
      )
      usingTaxId = false
      payload = buildPayload(false)
      await supabase
        .from('electronic_invoices')
        .update({ request_payload: payload, error: `RUC rechazado: ${result.error}`.slice(0, 500) })
        .eq('id', invoiceRow!.id)
      result = await emitInvoice(config, payload)
    }

    const now = new Date().toISOString()

    if (!result.autorizada) {
      await supabase
        .from('electronic_invoices')
        .update({
          status: 'rejected',
          error: result.error ?? 'rechazada',
          response_payload: result.raw as Record<string, unknown>,
          updated_at: now,
        })
        .eq('id', invoiceRow!.id)
      return { ok: false, invoiceId: invoiceRow!.id, error: result.error ?? 'rechazada' }
    }

    // The document exists at the DGI from here on, and this write is the only
    // record of it. Left as "being issued", the row is taken by the invoicing
    // cron for a document that stopped midway, and the provider is asked for
    // another. So the write is looked at, and tried again when not taken.
    const recordAuthorization = () =>
      supabase
        .from('electronic_invoices')
        .update({
          status: 'authorized',
          cufe: result.cufe,
          numero_documento: result.invoice ?? (result.secuence ? String(result.secuence) : null),
          protocolo_autorizacion: result.protocoloAutorizacion,
          fecha_autorizacion: result.fechaAutorizacion ?? now,
          qr_content: result.qrContent,
          response_payload: result.raw as Record<string, unknown>,
          error: null,
          emitted_at: now,
          updated_at: now,
        })
        .eq('id', invoiceRow!.id)
        .select('id')
    let recorded = false
    for (let attempt = 1; attempt <= RECORD_ATTEMPTS && !recorded; attempt++) {
      const { data, error } = await recordAuthorization()
      recorded = !error && !!data && data.length > 0
    }
    if (!recorded) {
      console.error(
        `ALARM: invoice ${result.invoice ?? ''} (CUFE ${result.cufe}) for order ${order.order_number} was authorized ` +
        `and could not be recorded on document ${invoiceRow!.id}. The invoicing cron will ask for another ` +
        'unless that document is marked authorized with this CUFE.'
      )
    }

    // Queue the paper CAFE. Deliberately after the document is safely
    // authorized and recorded, and deliberately non-fatal: a printer problem
    // must never fail an invoice that already exists at the DGI. Online orders
    // are skipped inside the queue (their CAFE goes by email).
    const { enqueueCafePrint } = await import('@/lib/print/queue')
    const queued = await enqueueCafePrint(invoiceRow!.id, supabase)
    if (!queued.ok) {
      console.error(`No se pudo encolar la impresión de ${invoiceRow!.id}: ${queued.error}`)
    }

    if (!isCredit) {
      await supabase
        .from('orders')
        .update({
          status: 'invoiced',
          invoiced_at: now,
          invoice_id: invoiceRow!.id,
          invoice_number: result.invoice ?? null,
          invoice_cufe: result.cufe ?? null,
          invoice_status: 'authorized',
          updated_at: now,
        })
        .eq('id', orderId)
        .in('status', ['posted', 'captured'])
      // An order that finished while its invoice could not be issued says so,
      // and the admin list counts it until the invoice exists. It does now,
      // whoever issued it (the cron, "Reintentar" on /admin/facturas).
      await supabase
        .from('orders')
        .update({ failure_code: null, failure_detail: null, updated_at: now })
        .eq('id', orderId)
        .eq('failure_code', 'invoice_failed')
    }

    return { ok: true, invoiceId: invoiceRow!.id, cufe: result.cufe! }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'error desconocido'
    if (invoiceRow) {
      await supabase
        .from('electronic_invoices')
        .update({ status: 'rejected', error: msg.slice(0, 500), updated_at: new Date().toISOString() })
        .eq('id', invoiceRow.id)
    }
    return { ok: false, invoiceId: invoiceRow?.id, error: msg }
  }
}

/**
 * Issues again a document that was rejected: "Reintentar" on /admin/facturas
 * and the invoicing cron. The payload is rebuilt from the order as it is now,
 * so a data fix is picked up.
 *
 * The rejected document is retired only once something has taken its place: a
 * new document row, or the order's own authorized invoice. It is often all
 * that says the order is still owed a document (a finished order is not looked
 * at again), so a retry that stops before it has a new row (the database did
 * not answer, payments that do not cover the order) leaves it as it was, to be
 * retried. A rejected document does not hold the order's one active invoice,
 * so nothing has to be freed before issuing.
 */
export async function reissueDocument(
  supabase: SupabaseClient,
  rejected: { id: string; order_id: string; doc_type: string; referenced_cufe: string | null }
): Promise<EmitOutcome> {
  const outcome = await emitInvoiceForOrder(rejected.order_id, {
    supabase,
    docType: rejected.doc_type,
    referencedCufe: rejected.referenced_cufe ?? undefined,
  })
  const replaced = outcome.ok ? !outcome.skipped : !!outcome.invoiceId
  if (replaced) {
    await supabase
      .from('electronic_invoices')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', rejected.id)
      .eq('status', 'rejected')
  }
  return outcome
}

/**
 * Nota de crédito for a refunded order, referencing the original factura's
 * CUFE (tipoDocumento 04). Falls back to a generic NC only if the original
 * has no CUFE on record.
 */
export async function emitCreditNoteForOrder(
  orderId: string,
  supabase?: SupabaseClient
): Promise<EmitOutcome> {
  const db = supabase ?? ordersAdminClient()
  const { data: original, error: originalNotRead } = await db
    .from('electronic_invoices')
    .select('cufe')
    .eq('order_id', orderId)
    .eq('doc_type', DOC_TYPE_FACTURA)
    .eq('status', 'authorized')
    .maybeSingle()
  // Not answered is not "never invoiced": the note would go out naming no
  // invoice, and a credit note cannot be taken back either.
  if (originalNotRead) return notAnswered(`the invoice of order ${orderId} could not be read`, originalNotRead)

  return emitInvoiceForOrder(orderId, {
    docType: DOC_TYPE_NOTA_CREDITO_REF,
    referencedCufe: original?.cufe ?? undefined,
    supabase: db,
  })
}
