'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { Loader2, RefreshCw, ShoppingBag } from 'lucide-react'
import { AdminPage } from '@/components/admin/AdminPage'
import { AdminTable, CardField, StatusPill, type AdminColumn } from '@/components/admin/AdminTable'
import { mayDoOnlineSalesAction, type OnlineSalesAccess } from '@/lib/giftcards/onlineSalesAccess'
import { resendQuestion, whatsappState } from '@/lib/giftshop/whatsappState'
import { cardSupportLines } from '@/lib/giftshop/supportLines'

interface OrderRow {
  id: string
  order_number: string
  status: string
  item_name: string | null
  total_cents: number
  buyer_name: string | null
  buyer_email: string
  buyer_phone: string | null
  recipient_name: string
  recipient_email: string | null
  recipient_phone: string | null
  mindbody_status: string
  tilopay_method: string | null
  mindbody_tender: string | null
  email_sent_at: string | null
  delivery_whatsapp: boolean | null
  whatsapp_sent_at: string | null
  whatsapp_error: string | null
  /** These two are absent where migration 20261207_gc_whatsapp_delivery has not run. */
  whatsapp_delivered_at?: string | null
  whatsapp_failure_notified_at?: string | null
  scheduled_send_at: string | null
  gift_card_id: string | null
  created_at: string
  paid_at: string | null
  fulfillment_error: string | null
  mindbody_error: string | null
}

type Tone = 'green' | 'amber' | 'red' | 'gray'
const STATUS_LABEL: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Pendiente', tone: 'amber' },
  paid: { label: 'Pagada', tone: 'green' },
  fulfilled: { label: 'Entregada', tone: 'green' },
  payment_failed: { label: 'Pago fallido', tone: 'red' },
  abandoned: { label: 'Abandonada', tone: 'gray' },
  refunded: { label: 'Reembolsada', tone: 'gray' },
}

const MB_LABEL: Record<string, string> = {
  registered: 'MB ✓',
  pending: 'MB …',
  failed: 'MB ✗',
  skipped: 'MB —',
}

export default function AdminGcOrdersPage() {
  const [orders, setOrders] = useState<OrderRow[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The list could not be loaded. Shown in place of the list: a list nobody
  // answered for is not "no orders yet".
  const [listError, setListError] = useState<string | null>(null)
  // What this admin may do here: everything, what the desk of the branch
  // these sales are recorded at may, or nothing but look ('view', the desk of
  // the other branch: lib/giftcards/onlineSalesAccess.ts). The API refuses the
  // rest either way; this only keeps those buttons off screen.
  const [access, setAccess] = useState<OnlineSalesAccess>('full')
  const viewOnly = access === 'view'
  // The card whose detail the desk that only looks has open.
  const [expanded, setExpanded] = useState<string | null>(null)
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      // Read after mount (window) so no Suspense boundary is needed.
      const qParam = new URLSearchParams(window.location.search).get('q') ?? ''
      setQ(qParam)
      const res = await fetch(
        `/api/admin/giftcards/orders${qParam ? `?q=${encodeURIComponent(qParam)}` : ''}`
      )
      const body = await res.json().catch(() => null)
      if (!res.ok || !body) {
        setListError(body?.error || 'No se pudo cargar la lista. Intenta de nuevo en unos segundos.')
        return
      }
      setListError(null)
      setOrders(body.data || [])
      setAccess(body.access ?? 'full')
    } catch {
      setListError('No se pudo cargar la lista. Intenta de nuevo en unos segundos.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const act = async (id: string, action: string) => {
    // "Reenviar" sends the WhatsApp again too: ask before it messages someone
    // who already has the gift.
    if (action === 'resend') {
      const sentBefore = orders.find((o) => o.id === id)
      const question = sentBefore ? resendQuestion(sentBefore) : null
      if (question && !confirm(question)) return
    }
    setBusyId(id)
    setError(null)
    try {
      let payload: Record<string, string> = { action }
      if (action === 'mark_paid') {
        const tpt = prompt(
          'ID de transacción Tilopay (tpt) verificado en el portal:'
        )
        if (!tpt) return
        payload = { action, tpt }
      }
      const res = await fetch(`/api/admin/giftcards/orders/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setError(body?.error || 'Acción falló')
      }
      await load()
    } finally {
      setBusyId(null)
    }
  }

  const money = (c: number) => `$${(c / 100).toFixed(2)}`
  const statusOf = (o: OrderRow) => STATUS_LABEL[o.status] ?? STATUS_LABEL.pending
  // Email, then the WhatsApp when the card asked for one (waiting, sent,
  // delivered or not delivered: lib/giftshop/whatsappState.ts), then its day.
  // A WhatsApp that was not delivered says why, in words, under the marks.
  const delivery = (o: OrderRow) => {
    const whatsapp = whatsappState(o)
    return (
      <>
        {o.email_sent_at ? '✉️✓' : '✉️—'}
        {whatsapp && (
          <>
            {' '}
            <span title={whatsapp.title} className={whatsapp.failed ? 'font-semibold text-red-600' : undefined}>
              {whatsapp.mark}
            </span>
          </>
        )}
        {o.scheduled_send_at ? ` 🗓 ${new Date(o.scheduled_send_at).toLocaleDateString('es-PA')}` : ''}
        {whatsapp?.failed && <span className="mt-0.5 block max-w-[240px] text-[11px] text-red-600">{whatsapp.title}</span>}
      </>
    )
  }

  const may = (action: string) => mayDoOnlineSalesAction(access, 'card', action)

  // One action set, shared by the desktop row and the mobile card.
  const actions = (o: OrderRow) => (
    busyId === o.id ? (
      <Loader2 className="h-4 w-4 animate-spin text-gold-600" />
    ) : (
      <div className="flex flex-wrap gap-1.5 text-xs">
        {(o.status === 'fulfilled' || o.status === 'paid') && may('resend') && (
          <button onClick={() => act(o.id, 'resend')}
            className="min-h-[44px] rounded-lg border border-beige-400 px-3 font-medium text-gold-700 hover:bg-beige/50">
            Reenviar
          </button>
        )}
        {o.mindbody_status === 'failed' && may('retry_mindbody') && (
          <button onClick={() => act(o.id, 'retry_mindbody')}
            className="min-h-[44px] rounded-lg border border-beige-400 px-3 font-medium text-gold-700 hover:bg-beige/50">
            Reintentar MB
          </button>
        )}
        {(o.status === 'pending' || o.status === 'payment_failed') && may('mark_paid') && (
          <button onClick={() => act(o.id, 'mark_paid')}
            className="min-h-[44px] rounded-lg border border-beige-400 px-3 font-medium text-gold-700 hover:bg-beige/50">
            Marcar pagada
          </button>
        )}
        {o.gift_card_id && !viewOnly && (
          <Link href={`/admin/giftcards/issued/${o.gift_card_id}/print`}
            className="inline-flex items-center min-h-[44px] rounded-lg border border-beige-400 px-3 text-warm-gray-500 hover:text-dark hover:bg-beige/50">
            Imprimir
          </Link>
        )}
      </div>
    )
  )

  // For the desk that only looks: the number opens, under the row, what it
  // needs to answer a customer (when the card was bought and paid, both
  // contacts, where the gift went). For everyone else it is the plain number.
  const orderNumber = (o: OrderRow, plain: React.ReactNode, className: string) =>
    viewOnly ? (
      <button onClick={() => setExpanded(expanded === o.id ? null : o.id)} aria-expanded={expanded === o.id}
        className={`${className} text-left text-gold-700 hover:underline`}>
        {o.order_number}
      </button>
    ) : plain
  const details = (o: OrderRow) => (
    <dl className="space-y-1 text-xs text-warm-gray-500">
      {cardSupportLines(o).map(line => (
        <div key={line.label} className="flex gap-3">
          <dt className="w-16 shrink-0 font-medium text-dark">{line.label}</dt>
          <dd className={`min-w-0 break-words ${line.alert ? 'text-red-600' : ''}`}>{line.text || '—'}</dd>
        </div>
      ))}
    </dl>
  )

  const columns: Array<AdminColumn<OrderRow>> = [
    {
      key: 'order',
      header: 'Pedido',
      cellClassName: 'font-mono text-xs',
      render: o => orderNumber(o, o.order_number, 'font-mono text-xs whitespace-nowrap'),
    },
    { key: 'item', header: 'Artículo', render: o => o.item_name },
    { key: 'total', header: 'Total', cellClassName: 'font-semibold tabular-nums', render: o => money(o.total_cents) },
    {
      key: 'people',
      header: 'Comprador → Destinatario',
      render: o => (
        <div className="max-w-[220px] truncate">
          {o.buyer_name || o.buyer_email} → {o.recipient_name}
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Método',
      cellClassName: 'text-xs text-warm-gray-500',
      render: o => <span title={o.tilopay_method || ''}>{o.mindbody_tender || o.tilopay_method || '—'}</span>,
    },
    {
      key: 'status',
      header: 'Estado',
      render: o => {
        const st = statusOf(o)
        return (
          <>
            <StatusPill tone={st.tone}>{st.label}</StatusPill>{' '}
            <span className="text-xs text-warm-gray-500" title={o.mindbody_error || ''}>
              {MB_LABEL[o.mindbody_status] || ''}
            </span>
          </>
        )
      },
    },
    { key: 'delivery', header: 'Entrega', cellClassName: 'text-xs text-warm-gray-500', render: delivery },
    // No action for the desk that only looks, so no column for them.
    ...(viewOnly ? [] : [{ key: 'actions', header: '', srHeader: 'Acciones', render: actions }]),
  ]

  const mobileCard = (o: OrderRow) => {
    const st = statusOf(o)
    return (
      <>
        <div className="flex items-start justify-between gap-3">
          {orderNumber(
            o,
            <span className="font-mono text-sm font-semibold text-dark break-all">{o.order_number}</span>,
            'font-mono text-sm font-semibold break-all'
          )}
          <StatusPill tone={st.tone}>{st.label}</StatusPill>
        </div>
        <p className="mt-1 text-2xl font-display font-semibold text-dark tabular-nums">{money(o.total_cents)}</p>
        <p className="text-sm text-dark">{o.item_name}</p>
        <dl className="mt-3 space-y-1">
          <CardField label="Compró">{o.buyer_name || o.buyer_email}</CardField>
          <CardField label="Para">{o.recipient_name}</CardField>
          <CardField label="Método">{o.mindbody_tender || o.tilopay_method || '—'}</CardField>
          <CardField label="Entrega">{delivery(o)}</CardField>
          <CardField label="Mindbody">{MB_LABEL[o.mindbody_status] || '—'}</CardField>
        </dl>
        {o.mindbody_error && <p className="mt-2 text-[11px] text-red-600">{o.mindbody_error}</p>}
        {!viewOnly && <div className="mt-3">{actions(o)}</div>}
      </>
    )
  }

  return (
    <AdminPage
      title="Pedidos Online"
      icon={ShoppingBag}
      breadcrumb={{ href: '/admin/giftcards', label: 'Gift Cards' }}
      description="Gift cards vendidas en la tienda del sitio (pagos vía Tilopay)."
      actions={
        <button onClick={load}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-beige-400 px-4 text-sm hover:bg-beige/50">
          <RefreshCw className="h-4 w-4" /> Actualizar
        </button>
      }
    >
      <div className="space-y-4">
        {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-600">{error}</p>}
        {access === 'branch' && (
          <p className="rounded-lg bg-beige/60 px-4 py-3 text-sm text-warm-gray-500">
            Estas ventas se registran en tu sucursal. Aquí puedes reenviar una tarjeta y reintentar su registro en Mindbody.
            Un pago pendiente o fallido lo revisa administración.
          </p>
        )}
        {viewOnly && (
          <p className="rounded-lg bg-beige/60 px-4 py-3 text-sm text-warm-gray-500">
            Pantalla de solo consulta, para responder a un cliente sobre una gift card comprada en línea. Desde esta
            pantalla no se hace ningún cambio ni reenvío: lo hace la gerencia. Un clic en el número del pedido muestra
            cuándo se compró, los datos de contacto y la entrega.
          </p>
        )}
        {q && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-warm-gray-500">
            <span className="rounded-full bg-beige/60 px-3 py-1 font-mono text-xs text-dark">Filtrando: {q}</span>
            <button type="button" onClick={() => window.location.assign('/admin/giftcards/orders')}
              className="inline-flex min-h-[44px] items-center text-gold-700 underline">
              Quitar filtro
            </button>
          </div>
        )}
        <AdminTable
          rows={orders}
          columns={columns}
          rowKey={o => o.id}
          mobileCard={mobileCard}
          loading={isLoading}
          error={listError}
          empty="Aún no hay pedidos. Cuando la tienda esté activa aparecerán aquí."
          expandedKey={viewOnly ? expanded : null}
          renderExpanded={details}
        />
      </div>
    </AdminPage>
  )
}
