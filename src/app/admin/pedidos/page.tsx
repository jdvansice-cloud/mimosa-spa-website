'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw, ShoppingBag } from 'lucide-react'
import { AdminPage } from '@/components/admin/AdminPage'
import { mayDoOnlineSalesAction, type OnlineSalesAccess } from '@/lib/giftcards/onlineSalesAccess'
import { AdminTable, CardField, StatusPill, type AdminColumn } from '@/components/admin/AdminTable'
import {
  VALUE_MISMATCH_PREFIX, canRetryOrder, captureUnconfirmed, cardValueMismatch, currentFailure, failureIsOver, holdNotReleased,
  needsAttention, posRefundPending, refundQuestion,
} from '@/lib/orders/paidStatus'
import type { AdminCardSummary } from '@/lib/orders/giftCardItems'
import { showsOrderBranch } from '@/lib/giftshop/supportLines'

interface OrderItem {
  item_type: string
  name_es: string
  total_cents: number
  appointment_start: string | null
  gc_serial: string | null
  mindbody_appointment_ids: number[] | null
}
interface OrderPayment {
  kind: string
  amount_cents: number
  status: string
  tilopay_tpt: string | null
  mindbody_tender: string | null
  gc_barcode: string | null
}
function siteLabel(id: number | null) {
  return id === 1 ? 'CDE' : id === 2 ? 'SFC' : 'Online'
}
interface OrderRow {
  id: string
  order_number: string
  status: string
  failure_code: string | null
  failure_detail: string | null
  buyer_name: string | null
  buyer_email: string | null
  buyer_phone: string | null
  location_id: number
  discount_cents: number
  tax_cents: number
  total_cents: number
  promo_code: string | null
  mindbody_sale_id: number | null
  mindbody_grand_total_cents: number | null
  posting_attempts: number
  pos_refund_required: boolean
  pos_refund_done_at: string | null
  authorized_at: string | null
  captured_at: string | null
  posted_at: string | null
  notes: string | null
  created_at: string
  items: OrderItem[]
  gift_card_children?: AdminCardSummary[]
  payments: OrderPayment[]
}

type Tone = 'green' | 'amber' | 'red' | 'gray'
const STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Borrador', tone: 'gray' },
  totals_verified: { label: 'Sin pagar', tone: 'gray' },
  authorized: { label: 'Autorizada', tone: 'amber' },
  booked: { label: 'Reservada', tone: 'amber' },
  captured: { label: 'Cobrada', tone: 'amber' },
  posted: { label: 'En Mindbody', tone: 'amber' },
  invoiced: { label: 'Facturada', tone: 'amber' },
  fulfilled: { label: 'Completada', tone: 'green' },
  expired: { label: 'Expirada', tone: 'gray' },
  cancelled: { label: 'Cancelada', tone: 'red' },
  refunded: { label: 'Reembolsada', tone: 'gray' },
}

const FAILURE: Record<string, string> = {
  auth_declined: 'Pago rechazado',
  slot_lost_voided: 'Horario perdido — autorización anulada',
  capture_failed: 'No se pudo cobrar la autorización',
  posting_failed: 'No se pudo registrar en Mindbody',
  invoice_failed: 'No se pudo facturar',
  gc_balance_short: 'Saldo de gift card insuficiente',
}

const HOLD_NOT_RELEASED = 'Horario perdido — falta liberar la retención en la tarjeta'
// An order that carries a note and no failure code: the pipeline leaves one
// when it could not reach Tilopay to capture, which the cron tries again by
// itself. The note is in the detail of the order.
const NOTE_WITHOUT_FAILURE = 'Con un aviso — abre el pedido para ver el detalle'

const money = (c: number) => `$${(c / 100).toFixed(2)}`
const dt = (s: string | null) =>
  s ? new Date(s).toLocaleString('es-PA', { timeZone: 'America/Panama', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'

export default function AdminPedidosPage() {
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What an action answered when it was not done. Shown above the list, which
  // stays on screen: the answer often says which button to use next.
  const [actionError, setActionError] = useState<string | null>(null)
  // The order whose hold Tilopay just refused to release. Only then is closing
  // it on the word of staff offered ("Cerrar de todos modos").
  const [releaseRefused, setReleaseRefused] = useState<string | null>(null)
  const [onlyAttention, setOnlyAttention] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  // What this admin may do here: everything, what the desk of the branch
  // online sales are recorded at may, or nothing but look ('view', the desk of
  // the other branch: lib/giftcards/onlineSalesAccess.ts). The API refuses the
  // rest either way; this only keeps those buttons off screen.
  const [access, setAccess] = useState<OnlineSalesAccess>('full')
  const may = (action: string) => mayDoOnlineSalesAction(access, 'order', action)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    setActionError(null)
    try {
      const res = await fetch(`/api/admin/orders${onlyAttention ? '?attention=1' : ''}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Error')
      setOrders(json.data ?? [])
      setAccess(json.access ?? 'full')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      setLoading(false)
    }
  }, [onlyAttention])

  useEffect(() => { load() }, [load])

  const act = async (id: string, action: string) => {
    const row = orders.find(o => o.id === id)
    const confirmMsg: Record<string, string> = {
      void: '¿Anular la autorización? El cliente no queda cobrado.',
      // Names the order, the buyer and the amount, so a click on the wrong row is caught.
      refund: row
        ? refundQuestion(row, money)
        : '¿Reembolsar el pago? Luego debes anular la venta en Mindbody y emitir la nota de crédito.',
      card_value_checked: '¿Ya corregiste el valor de la tarjeta en Mindbody?',
      hold_released: '¿Confirmas que la retención ya no aparece en Tilopay? El pedido dejará de contar como pendiente.',
      charge_confirmed:
        '¿Confirmas que en el portal de Tilopay este pedido aparece como cobrado (capturado)?\n\n' +
        'Si solo aparece autorizado, cancela y usa "Reintentar".\n\n' +
        'El pedido se completará sin volver a cobrar.',
      close_uncharged:
        '¿Cerrar este pedido sin cobrarlo?\n\n' +
        'Antes revisa en Tilopay que NO aparezca cobrado. Si aparece cobrado, cancela y usa "Ya está cobrado".\n\n' +
        'Se liberará la retención en la tarjeta y el pedido quedará cancelado. La cita en Mindbody no se cancela sola.',
      no_charge_confirmed:
        '¿Confirmas que en el portal de Tilopay este pedido NO aparece cobrado ni retenido?\n\n' +
        'Si aparece cobrado, cancela y usa "Ya está cobrado".\n\n' +
        'El pedido quedará cancelado sin cobro.',
    }
    const doneMsg: Record<string, string> = {
      refund: 'Reembolso hecho.',
      close_uncharged: 'Pedido cerrado sin cobro.',
      no_charge_confirmed: 'Pedido cerrado sin cobro.',
    }
    if (confirmMsg[action] && !confirm(confirmMsg[action])) return
    setBusyId(id)
    setActionError(null)
    try {
      const res = await fetch(`/api/admin/orders/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const json = await res.json()
      // 409: the order is no longer as this list showed it (someone else, or
      // the automatic run, got to it first). Show it as it is now, with the
      // reason the action was refused.
      if (res.status === 409) await load()
      if (json.needsConfirmation) setReleaseRefused(id)
      if (!res.ok) throw new Error(json.error || 'Error')
      if (json.manualSteps?.length) {
        alert(`${doneMsg[action] ?? 'Hecho.'}\n\nPasos manuales:\n• ${json.manualSteps.join('\n• ')}`)
      }
      await load()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Error')
    } finally {
      setBusyId(null)
    }
  }

  const attentionCount = orders.filter(needsAttention).length

  /**
   * Why the order went no further ("Pago rechazado"), or what it still lacks.
   * Nothing for a finished order that only carries an earlier attempt's failure.
   */
  const failureLabel = (o: OrderRow, margin = 'mt-1') => {
    const failure = currentFailure(o)
    const text = failure
      // "Autorización anulada" would be false here: the hold is still on the card.
      ? holdNotReleased(o) ? HOLD_NOT_RELEASED : FAILURE[failure] ?? failure
      : !o.failure_code && o.failure_detail ? NOTE_WITHOUT_FAILURE : null
    if (!text) return null
    return <p className={`${margin} text-[11px] text-red-600`}>{text}</p>
  }

  const orderCell = (o: OrderRow) => (
    <>
      <button onClick={() => setExpanded(expanded === o.id ? null : o.id)}
        aria-expanded={expanded === o.id}
        className="font-mono text-xs text-gold-700 hover:underline">
        {o.order_number}
      </button>
      <p className="text-[11px] text-warm-gray-500">{dt(o.created_at)}</p>
      {showsOrderBranch(access, o) && <p className="text-[11px] text-warm-gray-500">{siteLabel(o.location_id)}</p>}
    </>
  )

  const itemsCell = (o: OrderRow, tall = false) => (
    <>
      {o.items.map((it, i) => (
        <p key={i} className="text-xs text-dark">
          {it.item_type === 'gift_card' ? '🎁 ' : ''}{it.name_es}
          {it.appointment_start && <span className="text-warm-gray-500"> · {dt(it.appointment_start)}</span>}
        </p>
      ))}
      {(o.gift_card_children ?? []).map(c => (
        <div key={c.id}>
          <a href={`/admin/giftcards/orders?q=${encodeURIComponent(c.order_number)}`}
            className={`${tall ? 'flex min-h-[44px] items-center' : 'block'} text-[11px] text-gold-700 underline`}>
            {c.order_number} · {c.status}
          </a>
          {c.treatments && <p className="text-[11px] text-warm-gray-500">{c.treatments}</p>}
          {c.promotion_name && <p className="text-[11px] text-warm-gray-500">Promoción: {c.promotion_name}</p>}
          {(c.mindbody_error ?? '').startsWith(VALUE_MISMATCH_PREFIX) && (
            <p className="text-[11px] text-amber-700">{c.mindbody_error}</p>
          )}
        </div>
      ))}
      {o.promo_code && <p className="text-[11px] text-green-700">Código {o.promo_code}</p>}
    </>
  )

  const statusCell = (o: OrderRow) => {
    const st = STATUS[o.status] ?? { label: o.status, tone: 'gray' as const }
    return (
      <>
        <StatusPill tone={st.tone}>{st.label}</StatusPill>
        {failureLabel(o)}
        {posRefundPending(o) && (
          <p className="mt-1 text-[11px] text-amber-700">
            Falta registrar el reembolso de la venta #{o.mindbody_sale_id} en Mindbody (POS)
          </p>
        )}
        {o.pos_refund_required && o.pos_refund_done_at && (
          <p className="mt-1 text-[11px] text-warm-gray-500">Reembolso registrado en Mindbody</p>
        )}
      </>
    )
  }

  const mindbodyCell = (o: OrderRow) => (
    o.mindbody_sale_id ? (
      <span className="text-green-700">Venta #{o.mindbody_sale_id}</span>
    ) : o.items.some(i => i.item_type === 'service') ? (
      <span className="text-warm-gray-500">— {o.posting_attempts > 0 && `(${o.posting_attempts} intentos)`}</span>
    ) : (
      <span className="text-warm-gray-500">n/a</span>
    )
  )

  const actions = (o: OrderRow) => (
    <div className="flex flex-wrap gap-1.5">
      {/* Only for a paid order with work left: "Reintentar" runs the paid-order
          pipeline, so it is never offered for a declined, abandoned, cancelled
          or refunded order, nor for a finished one with nothing owed. */}
      {canRetryOrder(o) && !posRefundPending(o) && may(o.failure_code === 'capture_failed' ? 'capture' : 'retry') && (
        <button
          onClick={() => act(o.id, o.failure_code === 'capture_failed' ? 'capture' : 'retry')}
          disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg bg-dark px-3 text-xs font-medium text-cream disabled:opacity-50"
        >
          {busyId === o.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Reintentar'}
        </button>
      )}
      {/* A capture that did not come back approved. "Reintentar" asks Tilopay
          again; this is for when the Tilopay portal already shows the charge
          (its answer was lost, or the hold had been captured before), and
          asking again only gets refused. */}
      {captureUnconfirmed(o) && may('charge_confirmed') && (
        <button onClick={() => act(o.id, 'charge_confirmed')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs disabled:opacity-50">
          Ya está cobrado
        </button>
      )}
      {/* The capture cannot go through any more (the hold lapsed, the card was
          closed) and the charge is not in Tilopay: give the order up. Tilopay
          is asked to release the hold; only after it refuses is closing the
          order on the word of staff offered. */}
      {captureUnconfirmed(o) && may('close_uncharged') && (
        <button onClick={() => act(o.id, 'close_uncharged')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs text-red-600 disabled:opacity-50">
          Cerrar sin cobrar
        </button>
      )}
      {captureUnconfirmed(o) && releaseRefused === o.id && may('no_charge_confirmed') && (
        <button onClick={() => act(o.id, 'no_charge_confirmed')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs text-red-600 disabled:opacity-50">
          Cerrar de todos modos
        </button>
      )}
      {posRefundPending(o) && may('pos_refund_done') && (
        <button onClick={() => act(o.id, 'pos_refund_done')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg bg-dark px-3 text-xs font-medium text-cream disabled:opacity-50">
          {busyId === o.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Ya registré el reembolso'}
        </button>
      )}
      {o.status === 'authorized' && may('void') && (
        <button onClick={() => act(o.id, 'void')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs disabled:opacity-50">
          Anular
        </button>
      )}
      {/* A lost slot whose hold was not released: try the release again at
          Tilopay, or confirm it is already gone there (it lapsed, or was
          released in the Tilopay portal). */}
      {holdNotReleased(o) && may('void') && (
        <>
          <button onClick={() => act(o.id, 'void')} disabled={busyId === o.id}
            className="min-h-[44px] rounded-lg bg-dark px-3 text-xs font-medium text-cream disabled:opacity-50">
            {busyId === o.id ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Liberar retención'}
          </button>
          <button onClick={() => act(o.id, 'hold_released')} disabled={busyId === o.id}
            className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs disabled:opacity-50">
            Ya está liberada
          </button>
        </>
      )}
      {cardValueMismatch(o) && may('card_value_checked') && (
        <button onClick={() => act(o.id, 'card_value_checked')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs disabled:opacity-50">
          Valor corregido en Mindbody
        </button>
      )}
      {['captured', 'posted', 'invoiced', 'fulfilled'].includes(o.status) && may('refund') && (
        <button onClick={() => act(o.id, 'refund')} disabled={busyId === o.id}
          className="min-h-[44px] rounded-lg border border-beige-400 px-3 text-xs text-red-600 disabled:opacity-50">
          Reembolsar
        </button>
      )}
    </div>
  )

  /** Payment breakdown — shown inline when a row is expanded. */
  const details = (o: OrderRow) => (
    <div className="mt-2 space-y-1 rounded-lg bg-beige/40 p-2 text-[11px] text-warm-gray-500">
      {o.payments.map((p, i) => (
        <p key={i}>
          {p.kind === 'tilopay' ? (p.mindbody_tender ?? 'Tarjeta') : p.kind === 'gift_card' ? `Gift card ${p.gc_barcode}` : p.kind}
          {' · '}{money(p.amount_cents)}{' · '}{p.status}
          {p.tilopay_tpt && ` · tpt ${p.tilopay_tpt}`}
        </p>
      ))}
      {o.mindbody_grand_total_cents != null && o.mindbody_grand_total_cents !== o.total_cents && (
        <p className="text-red-600">
          Mindbody calculó {money(o.mindbody_grand_total_cents)} vs {money(o.total_cents)} de la orden.
        </p>
      )}
      {o.failure_detail && !failureIsOver(o) && <p className="text-red-600">{o.failure_detail}</p>}
      {o.notes && <p>{o.notes}</p>}
      <p>Autorizada {dt(o.authorized_at)} · Cobrada {dt(o.captured_at)} · Registrada {dt(o.posted_at)}</p>
    </div>
  )

  const columns: Array<AdminColumn<OrderRow>> = [
    { key: 'order', header: 'Pedido', render: orderCell },
    {
      key: 'client',
      header: 'Cliente',
      render: o => (
        <>
          <p className="text-dark">{o.buyer_name ?? '—'}</p>
          <p className="text-[11px] text-warm-gray-500">{o.buyer_email}</p>
        </>
      ),
    },
    { key: 'items', header: 'Artículos', render: o => itemsCell(o) },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      cellClassName: 'tabular-nums',
      render: o => (
        <>
          {money(o.total_cents)}
          {o.discount_cents > 0 && <p className="text-[11px] text-green-700">−{money(o.discount_cents)}</p>}
        </>
      ),
    },
    { key: 'status', header: 'Estado', render: statusCell },
    { key: 'mindbody', header: 'Mindbody', cellClassName: 'text-xs', render: mindbodyCell },
    {
      key: 'actions',
      header: '',
      srHeader: 'Acciones',
      render: o => (
        <>
          {actions(o)}
          {expanded === o.id && details(o)}
        </>
      ),
    },
  ]

  const mobileCard = (o: OrderRow) => {
    const st = STATUS[o.status] ?? { label: o.status, tone: 'gray' as const }
    return (
      <>
        <div className="flex items-start justify-between gap-3">
          <button onClick={() => setExpanded(expanded === o.id ? null : o.id)}
            aria-expanded={expanded === o.id}
            className="font-mono text-sm font-semibold text-gold-700 hover:underline break-all">
            {o.order_number}
          </button>
          <StatusPill tone={st.tone}>{st.label}</StatusPill>
        </div>
        <p className="mt-1 text-2xl font-display font-semibold text-dark tabular-nums">
          {money(o.total_cents)}
          {o.discount_cents > 0 && (
            <span className="ml-2 text-sm font-body font-normal text-green-700">−{money(o.discount_cents)}</span>
          )}
        </p>
        <div className="mt-2">{itemsCell(o, true)}</div>
        <dl className="mt-3 space-y-1">
          <CardField label="Cliente">{o.buyer_name ?? o.buyer_email}</CardField>
          {showsOrderBranch(access, o) && <CardField label="Sucursal">{siteLabel(o.location_id)}</CardField>}
          <CardField label="Creada">{dt(o.created_at)}</CardField>
          <CardField label="Mindbody">{mindbodyCell(o)}</CardField>
        </dl>
        {failureLabel(o, 'mt-2')}
        <div className="mt-3">{actions(o)}</div>
        {expanded === o.id && details(o)}
      </>
    )
  }

  return (
    <AdminPage
      title="Pedidos en línea"
      icon={ShoppingBag}
      description="Servicios y gift cards pagados en el sitio. Mindbody sigue siendo el sistema de registro."
      actions={
        <>
          <label className="flex items-center gap-2 text-sm text-warm-gray-500">
            <input type="checkbox" checked={onlyAttention} onChange={e => setOnlyAttention(e.target.checked)} />
            Solo los que necesitan atención
          </label>
          <button onClick={load}
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-beige-400 px-4 text-sm hover:bg-beige/50">
            <RefreshCw className="h-4 w-4" /> Actualizar
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {/* A list of work to do: not shown to the desk that only looks. */}
        {attentionCount > 0 && !onlyAttention && access !== 'view' && (
          <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {attentionCount} pedido(s) necesitan atención (proceso incompleto, reembolso por registrar, retención sin liberar o gift card con valor distinto).
          </div>
        )}
        {access === 'branch' && (
          <p className="rounded-lg bg-beige/60 px-4 py-3 text-sm text-warm-gray-500">
            Estas ventas se registran en tu sucursal. Aquí puedes reintentar un pedido pagado que quedó incompleto y confirmar
            el valor de una tarjeta que ya corregiste en Mindbody. Reembolsos, anulaciones y cierres los hace administración.
          </p>
        )}
        {access === 'view' && (
          <p className="rounded-lg bg-beige/60 px-4 py-3 text-sm text-warm-gray-500">
            Pantalla de solo consulta, para responder a un cliente sobre su compra en línea. Desde esta pantalla no se hace
            ningún cambio en un pedido: cualquier cambio lo hace la gerencia. Un clic en el número del pedido muestra el
            detalle del pago.
          </p>
        )}
        {actionError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            {actionError}
          </div>
        )}
        <AdminTable
          rows={orders}
          columns={columns}
          rowKey={o => o.id}
          mobileCard={mobileCard}
          loading={loading}
          error={error}
          empty={onlyAttention ? 'Ningún pedido necesita atención.' : 'No hay pedidos todavía.'}
        />
      </div>
    </AdminPage>
  )
}
