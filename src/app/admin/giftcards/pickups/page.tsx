'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, PackageCheck, RefreshCw } from 'lucide-react'
import { AdminPage } from '@/components/admin/AdminPage'
import { AdminTable, CardField, StatusPill, type AdminColumn } from '@/components/admin/AdminTable'
import type { PickupAction, PickupState } from '@/lib/giftshop/pickup'
import {
  BUTTON_LABEL,
  DELIVERED_TO_MAX,
  PICKUP_FILTERS,
  PICKUP_STATE_VIEW,
  PICKUPS_CHANGED_EVENT,
  deliveredToValue,
  pickupActionMessage,
  pickupCardTreatments,
  pickupListUrl,
  pickupRowView,
  type ActionMessage,
  type PickupButton,
  type PickupFilter,
} from '@/lib/giftshop/pickupScreen'

/** A row of GET /api/admin/giftcards/pickups. */
interface PickupListRow {
  id: string
  order_number: string
  gift_card_id: string
  serial: string | null
  item_name: string | null
  treatments: string[] | null
  amount_cents: number | null
  buyer_name: string | null
  buyer_phone: string | null
  buyer_email: string | null
  recipient_name: string | null
  paid_at: string | null
  branch_id: string | null
  branch_name: string | null
  state: PickupState
  pickup_delivered_at: string | null
  pickup_delivered_to: string | null
  refunded: boolean
  stale: boolean
  notice_not_sent: boolean
  may: Record<PickupAction, boolean>
}

type PostAction = Exclude<PickupAction, 'print_options'>

const money = (c: number | null) => (c == null ? '' : `$${(c / 100).toFixed(2)}`)
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-PA', { dateStyle: 'short', timeStyle: 'short' }) : '—')

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-4 py-2 rounded-full text-sm font-semibold border transition-colors ${
        active ? 'bg-dark text-white border-dark' : 'bg-white text-warm-gray-500 border-beige-400 hover:bg-beige'
      }`}
    >
      {children}
    </button>
  )
}

const BUTTON_CLASS =
  'inline-flex items-center min-h-[44px] rounded-lg border border-beige-400 px-3 font-medium text-gold-700 hover:bg-beige/50 disabled:opacity-50 disabled:cursor-not-allowed'

export default function AdminGiftCardPickupsPage() {
  const [rows, setRows] = useState<PickupListRow[]>([])
  const [desk, setDesk] = useState(true)
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([])
  const [filter, setFilter] = useState<PickupFilter>('')
  const [branch, setBranch] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [message, setMessage] = useState<ActionMessage | null>(null)
  // The row whose request is in flight: its buttons stay disabled until it answers.
  const [busyId, setBusyId] = useState<string | null>(null)
  const busyRef = useRef<string | null>(null)
  // "¿Quién la recoge?" open under this row.
  const [deliverFor, setDeliverFor] = useState<string | null>(null)
  const [deliverTo, setDeliverTo] = useState('')

  // Only the latest request may fill the list: an earlier filter's answer that lands last is dropped.
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setIsLoading(true)
    try {
      const res = await fetch(pickupListUrl(filter, branch))
      const body = await res.json().catch(() => null)
      if (seq !== loadSeq.current) return
      if (!res.ok || !body) {
        setListError(body?.error || 'No se pudo cargar la lista. Intentar de nuevo en unos segundos.')
        return
      }
      setListError(null)
      setRows(body.rows ?? [])
      setDesk(body.desk !== false)
      setBranches(body.branches ?? [])
    } catch {
      if (seq === loadSeq.current) setListError('No se pudo cargar la lista. Intentar de nuevo en unos segundos.')
    } finally {
      if (seq === loadSeq.current) setIsLoading(false)
    }
  }, [filter, branch])

  useEffect(() => {
    load()
  }, [load])

  const act = async (id: string, action: PostAction, deliveredTo?: string) => {
    if (busyRef.current) return
    busyRef.current = id
    setBusyId(id)
    setMessage(null)
    try {
      const res = await fetch(`/api/admin/giftcards/pickups/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(deliveredTo ? { action, deliveredTo } : { action }),
      })
      const body = await res.json().catch(() => null)
      setMessage(pickupActionMessage(action, res.ok, body))
      // A refused delivery keeps the form open with the name typed.
      if (action === 'delivered' && res.ok) {
        setDeliverFor(null)
        setDeliverTo('')
      }
      window.dispatchEvent(new Event(PICKUPS_CHANGED_EVENT))
      await load()
    } catch {
      setMessage({ tone: 'error', text: 'No se pudo guardar.' })
    } finally {
      busyRef.current = null
      setBusyId(null)
    }
  }

  const onButton = (r: PickupListRow, b: Exclude<PickupButton, 'print'>) => {
    if (b === 'delivered') {
      setDeliverFor(r.id)
      setDeliverTo('')
      return
    }
    void act(r.id, b)
  }

  const actions = (r: PickupListRow) => {
    const view = pickupRowView(r, desk)
    const busy = busyId === r.id
    return (
      <div className="space-y-2">
        {view.refundNote && (
          <p className={desk ? 'text-sm font-medium text-red-700' : 'text-xs font-semibold text-red-700'}>{view.refundNote}</p>
        )}
        {view.buttons.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {view.buttons.map(b =>
              b === 'print' ? (
                <Link key={b} href={`/admin/giftcards/issued/${r.gift_card_id}/print`} className={BUTTON_CLASS}>
                  {BUTTON_LABEL[b]}
                </Link>
              ) : (
                <button key={b} type="button" disabled={busy || deliverFor === r.id} onClick={() => onButton(r, b)} className={BUTTON_CLASS}>
                  {BUTTON_LABEL[b]}
                </button>
              ),
            )}
            {busy && <Loader2 className="h-4 w-4 animate-spin text-gold-600" aria-label="Guardando" />}
          </div>
        )}
        {deliverFor === r.id && (
          <form
            className="flex flex-wrap items-end gap-2 rounded-lg border border-beige-300 bg-beige-50 p-3"
            onSubmit={e => {
              e.preventDefault()
              void act(r.id, 'delivered', deliveredToValue(deliverTo))
            }}
          >
            <label className="flex flex-col gap-1 text-sm text-dark">
              ¿Quién la recoge?
              <input
                type="text"
                value={deliverTo}
                maxLength={DELIVERED_TO_MAX}
                onChange={e => setDeliverTo(e.target.value)}
                placeholder="Nombre (opcional)"
                autoFocus
                className="min-h-[44px] rounded-lg border border-beige-400 bg-white px-3 font-normal focus:outline-none focus:ring-2 focus:ring-gold-500"
              />
            </label>
            <button type="submit" disabled={busy} className={BUTTON_CLASS}>
              Confirmar entrega
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => { setDeliverFor(null); setDeliverTo('') }}
              className="inline-flex items-center min-h-[44px] px-3 text-sm text-warm-gray-500 hover:text-dark disabled:opacity-50"
            >
              Cancelar
            </button>
          </form>
        )}
      </div>
    )
  }

  const card = (r: PickupListRow) => (
    <div className="max-w-[220px]">
      <div className="font-mono text-xs text-dark">{r.serial ?? '—'}</div>
      <div className="text-xs text-warm-gray-500">
        {[r.item_name, money(r.amount_cents)].filter(Boolean).join(' · ')}
      </div>
      {pickupCardTreatments(r.treatments) && (
        <div className="text-xs text-warm-gray-500 truncate" title={pickupCardTreatments(r.treatments)}>
          {pickupCardTreatments(r.treatments)}
        </div>
      )}
    </div>
  )

  const buyer = (r: PickupListRow) => (
    <div className="max-w-[220px] text-xs">
      <div className="text-sm text-dark">{r.buyer_name || '—'}</div>
      {r.buyer_phone && <div className="text-warm-gray-500">{r.buyer_phone}</div>}
      {r.buyer_email && <div className="text-warm-gray-500 truncate">{r.buyer_email}</div>}
    </div>
  )

  const stateCell = (r: PickupListRow) => {
    const st = PICKUP_STATE_VIEW[r.state]
    const view = pickupRowView(r, desk)
    return (
      <div className="space-y-1">
        <StatusPill tone={st.tone}>{st.label}</StatusPill>
        {view.noticeNotSent && <div className="text-xs font-semibold text-amber-700">aviso no enviado</div>}
        {view.highlight && <div className="text-xs font-semibold text-amber-700">Más de 3 días sin preparar</div>}
        {r.state === 'entregada' && (
          <div className="text-xs text-warm-gray-500">
            {when(r.pickup_delivered_at)}
            {r.pickup_delivered_to ? ` · a ${r.pickup_delivered_to}` : ''}
          </div>
        )}
      </div>
    )
  }

  const columns: Array<AdminColumn<PickupListRow>> = [
    { key: 'order', header: 'Pedido', cellClassName: 'font-mono text-xs', render: r => r.order_number },
    { key: 'card', header: 'Tarjeta', render: card },
    { key: 'buyer', header: 'Comprador', render: buyer },
    { key: 'recipient', header: 'Para quién', render: r => r.recipient_name || '—' },
    { key: 'paid', header: 'Pagada el', cellClassName: 'text-xs text-warm-gray-500', render: r => when(r.paid_at) },
    ...(!desk ? [{ key: 'branch', header: 'Sede', render: (r: PickupListRow) => r.branch_name || '—' }] : []),
    { key: 'state', header: 'Estado', render: stateCell },
    { key: 'actions', header: '', srHeader: 'Acciones', render: actions },
  ]

  const mobileCard = (r: PickupListRow) => {
    const st = PICKUP_STATE_VIEW[r.state]
    const view = pickupRowView(r, desk)
    return (
      <div className={view.highlight ? '-m-4 p-4 rounded-xl bg-amber-50' : ''}>
        <div className="flex items-start justify-between gap-3">
          <span className="font-mono text-sm font-semibold text-dark break-all">{r.order_number}</span>
          <StatusPill tone={st.tone}>{st.label}</StatusPill>
        </div>
        {view.noticeNotSent && <p className="mt-1 text-xs font-semibold text-amber-700">aviso no enviado</p>}
        {view.highlight && <p className="mt-1 text-xs font-semibold text-amber-700">Más de 3 días sin preparar</p>}
        <dl className="mt-3 space-y-1">
          <CardField label="Tarjeta">{card(r)}</CardField>
          <CardField label="Comprador">{buyer(r)}</CardField>
          <CardField label="Para quién">{r.recipient_name || '—'}</CardField>
          <CardField label="Pagada el">{when(r.paid_at)}</CardField>
          {!desk && <CardField label="Sede">{r.branch_name || '—'}</CardField>}
          {r.state === 'entregada' && (
            <CardField label="Entregada">
              {when(r.pickup_delivered_at)}
              {r.pickup_delivered_to ? ` · a ${r.pickup_delivered_to}` : ''}
            </CardField>
          )}
        </dl>
        <div className="mt-3">{actions(r)}</div>
      </div>
    )
  }

  const MESSAGE_CLASS: Record<ActionMessage['tone'], string> = {
    ok: 'bg-green-50 text-green-800',
    warn: 'bg-amber-50 text-amber-800',
    error: 'bg-red-50 text-red-600',
  }

  return (
    <AdminPage
      title="Por entregar"
      icon={PackageCheck}
      description="Gift cards físicas compradas en línea para recoger en el spa: preparar, marcar lista y entregar."
      actions={
        <button onClick={load}
          className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-beige-400 px-4 text-sm hover:bg-beige/50">
          <RefreshCw className="h-4 w-4" /> Actualizar
        </button>
      }
    >
      <div className="space-y-4">
        {message && (
          <p role="status" className={`rounded-lg px-4 py-3 text-sm ${MESSAGE_CLASS[message.tone]}`}>{message.text}</p>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Estado">
            {PICKUP_FILTERS.map(f => (
              <Pill key={f.value || 'pending'} active={filter === f.value} onClick={() => setFilter(f.value)}>
                {f.label}
              </Pill>
            ))}
          </div>
          {!desk && (
            <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-warm-gray-500">
              Sede
              <select
                value={branch}
                onChange={e => setBranch(e.target.value)}
                className="min-h-[44px] rounded-lg border border-beige-400 bg-white px-3 text-dark font-normal focus:outline-none focus:ring-2 focus:ring-gold-500 focus:border-gold"
              >
                <option value="">Todas</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          )}
        </div>

        <AdminTable
          rows={rows}
          columns={columns}
          rowKey={r => r.id}
          mobileCard={mobileCard}
          loading={isLoading}
          error={listError}
          rowProps={r => (r.stale ? { className: 'bg-amber-50' } : {})}
          empty="No hay tarjetas en esta lista."
        />
      </div>
    </AdminPage>
  )
}
