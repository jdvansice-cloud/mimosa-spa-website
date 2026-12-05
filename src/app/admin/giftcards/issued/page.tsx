'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Gift, ArrowLeft, Plus, Printer, Loader2, RefreshCw, Search, X,
  ChevronLeft, ChevronRight, ChevronDown, Pencil, BookOpen,
} from 'lucide-react'
import { Button } from '@/components/ui'
import { AdminTable, CardField, StatusPill, type AdminColumn } from '@/components/admin/AdminTable'
import { GiftCardDetail, type GiftCardDetailData } from '@/components/admin/giftcards/GiftCardDetail'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import { isPrivilege } from '@/lib/giftcards/privilege'

interface IssuedRow {
  id: string
  serial: string
  format?: string | null
  buyer_name: string
  recipient_name: string
  amount_cents: number
  gift_treatment_names: string[] | null
  gift_card_serial_config_id: string | null
  /** Branch name, `Online`, or `Sin sede` (from the server). */
  origin: string
  issued_at: string
  redeemed_at: string | null
  sold_at: string | null
  mindbody_remaining_balance_cents: number | null
  mindbody_synced_at: string | null
}

interface OriginOption {
  id: string
  label: string
}

type Status = '' | 'emitida' | 'vendida' | 'usada'

const STATUS_FILTERS: Array<{ key: Status; label: string }> = [
  { key: '', label: 'Todas' },
  { key: 'emitida', label: 'Emitidas' },
  { key: 'vendida', label: 'Vendidas' },
  { key: 'usada', label: 'Usadas' },
]

/** Privilege cards run on their own serial series — let staff pull them apart. */
type Kind = '' | 'gift' | 'privilege'

const KIND_FILTERS: Array<{ key: Kind; label: string }> = [
  { key: '', label: 'Todos los tipos' },
  { key: 'gift', label: 'Gift Cards' },
  { key: 'privilege', label: 'Privilege' },
]

const PAGE_SIZE = 25

/** "Mimosa Spa | Costa del Este" → "Costa del Este" so the pill fits one line. */
function shortLocation(name: string): string {
  const parts = name.split('|')
  return (parts.length > 1 ? parts[parts.length - 1] : name).trim()
}

function formatMoney(cents: number) {
  return `$${(cents / 100).toFixed(2)}`
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('es-PA', { dateStyle: 'short', timeStyle: 'short' })
}

/**
 * Three lifecycle states, in the order a card moves through them:
 *   Emitida — the serial was generated here; Mindbody hasn't seen it yet
 *   Vendida — the serial exists in Mindbody and still has balance
 *   Usada   — Mindbody reports the balance fully consumed
 */
function statusLabel(row: IssuedRow): { label: string; tone: 'green' | 'amber' | 'gray' } {
  if (row.redeemed_at) return { label: 'Usada', tone: 'gray' }
  if (row.sold_at) return { label: 'Vendida', tone: 'green' }
  return { label: 'Emitida', tone: 'amber' }
}

/** Only an Emitida card can still change — after the sale the record is frozen. */
const isEditable = (row: IssuedRow) => !row.sold_at && !row.redeemed_at

/** Marks a Privilege card wherever its serial is shown. */
function PrivilegeTag() {
  return (
    <span className="ml-2 align-middle rounded bg-gold/15 px-1.5 py-0.5 font-body text-[10px] font-bold uppercase tracking-wide text-gold-700">
      Privilege
    </span>
  )
}

/** Pill filter — shared vocabulary with the KPIs section. */
function Pill({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-4 py-2 rounded-full text-sm font-semibold border transition-colors ${
        active
          ? 'bg-dark text-white border-dark'
          : 'bg-white text-warm-gray-500 border-beige-400 hover:bg-beige'
      }`}
    >
      {children}
    </button>
  )
}

export default function AdminGiftCardsIssuedPage() {
  return (
    <Suspense fallback={null}>
      <IssuedList />
    </Suspense>
  )
}

function IssuedList() {
  // The dashboard links here pre-filtered, e.g. ?status=emitida or ?kind=privilege.
  const searchParams = useSearchParams()
  const initialStatus = searchParams.get('status')
  const initialKind = searchParams.get('kind')

  const [rows, setRows] = useState<IssuedRow[]>([])
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [syncingId, setSyncingId] = useState<string | null>(null)
  // Inline detail expansion: id of the open row, plus a cache so re-opening a
  // card doesn't refetch. Row-list reloads keep the cache — it's tiny.
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [detailCache, setDetailCache] = useState<Record<string, GiftCardDetailData | 'loading' | 'error'>>({})
  const [toast, setToast] = useState<string | null>(null)

  // Filters
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [status, setStatus] = useState<Status>(
    STATUS_FILTERS.some(f => f.key && f.key === initialStatus) ? initialStatus as Status : '',
  )
  const [kind, setKind] = useState<Kind>(
    KIND_FILTERS.some(f => f.key && f.key === initialKind) ? initialKind as Kind : '',
  )
  // null = untouched: the server then starts a branch desk on its own series
  // (or on every origin while searching) and a full admin on every origin.
  const [origin, setOrigin] = useState<string | null>(null)
  const [page, setPage] = useState(1)

  const [origins, setOrigins] = useState<OriginOption[]>([])
  const [ownOrigin, setOwnOrigin] = useState<string | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  // Guards against a slow early request overwriting a newer one while typing.
  const requestSeq = useRef(0)

  // Page resets ride along with the filter change itself — doing it in a
  // separate effect would let one request fire against the stale page first.
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [search])

  const load = useCallback(async () => {
    const seq = ++requestSeq.current
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
      if (debouncedSearch) params.set('q', debouncedSearch)
      if (status) params.set('status', status)
      if (kind) params.set('kind', kind)
      if (origin !== null) params.set('origin', origin)

      const res = await fetch(`/api/admin/giftcards/issued?${params}`)
      const data = await res.json()
      if (seq !== requestSeq.current) return
      if (!res.ok) throw new Error(data?.error || 'Error al cargar')
      setRows(data.data ?? [])
      setTotal(data.total ?? 0)
      setOrigins(data.origins ?? [])
      setOwnOrigin(data.ownOrigin ?? null)
      setTotalPages(data.totalPages ?? 1)
      // The server clamps a page that's past the end of the result set.
      if (typeof data.page === 'number' && data.page !== page) setPage(data.page)
    } catch (e) {
      if (seq !== requestSeq.current) return
      setError(e instanceof Error ? e.message : 'Error al cargar')
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [page, debouncedSearch, status, kind, origin])

  useEffect(() => { load() }, [load])

  // Staff arrive here to look up a serial — put the cursor where they'll type.
  useEffect(() => { searchRef.current?.focus() }, [])

  const handleSync = async (id: string) => {
    setSyncingId(id)
    setToast(null)
    try {
      const res = await fetch(`/api/admin/giftcards/issued/${id}/sync`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Error al sincronizar')
      if (data.status === 'not_found_in_mindbody') {
        setToast(data.message || 'No encontrada en Mindbody todavía.')
      } else {
        setToast('Sincronizada con Mindbody.')
      }
      await load()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Error al sincronizar')
    } finally {
      setSyncingId(null)
      setTimeout(() => setToast(null), 4000)
    }
  }

  const toggleDetail = async (id: string) => {
    if (expandedId === id) { setExpandedId(null); return }
    setExpandedId(id)
    if (detailCache[id] && detailCache[id] !== 'error') return
    setDetailCache(c => ({ ...c, [id]: 'loading' }))
    try {
      const res = await fetch(`/api/admin/giftcards/issued/${id}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || 'Error')
      setDetailCache(c => ({ ...c, [id]: data.data }))
    } catch {
      setDetailCache(c => ({ ...c, [id]: 'error' }))
    }
  }

  const renderExpanded = (row: IssuedRow) => {
    const d = detailCache[row.id]
    if (!d || d === 'loading') {
      return <div className="flex justify-center py-6"><Loader2 className="h-6 w-6 animate-spin text-gold-600" /></div>
    }
    if (d === 'error') {
      return <div className="py-4 text-sm text-red-700">No se pudo cargar el detalle. Intenta de nuevo.</div>
    }
    return <GiftCardDetail card={d} />
  }

  // What the server is showing when no origin was chosen: a search looks at
  // every origin, otherwise a branch desk sees its own.
  const shownOrigin = origin ?? (debouncedSearch ? 'all' : ownOrigin ?? 'all')
  const hasFilters = !!debouncedSearch || !!status || !!kind || origin !== null
  const clearFilters = () => { setSearch(''); setStatus(''); setKind(''); setOrigin(null); setPage(1) }

  const firstOnPage = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const lastOnPage = Math.min(page * PAGE_SIZE, total)

  const syncButton = (row: IssuedRow, className: string) => (
    <button
      type="button"
      onClick={() => handleSync(row.id)}
      disabled={syncingId === row.id}
      title="Sincronizar con Mindbody"
      aria-label={`Sincronizar ${row.serial} con Mindbody`}
      className={className}
    >
      {syncingId === row.id
        ? <Loader2 className="h-5 w-5 animate-spin" />
        : <RefreshCw className="h-5 w-5" />}
    </button>
  )

  const balance = (row: IssuedRow) =>
    row.mindbody_remaining_balance_cents != null
      ? formatMoney(row.mindbody_remaining_balance_cents)
      : null

  const columns: Array<AdminColumn<IssuedRow>> = [
    {
      key: 'serial',
      header: 'Serial',
      cellClassName: 'font-mono',
      render: r => (
        <button
          type="button"
          onClick={() => toggleDetail(r.id)}
          aria-expanded={expandedId === r.id}
          className="inline-flex items-center gap-1.5 text-dark underline decoration-beige-400 underline-offset-2 hover:decoration-gold"
        >
          {expandedId === r.id
            ? <ChevronDown className="h-4 w-4 text-gold-600" />
            : <ChevronRight className="h-4 w-4 text-warm-gray-400" />}
          {r.serial}
          {isPrivilege(r) && <PrivilegeTag />}
        </button>
      ),
    },
    { key: 'origin', header: 'Origen', render: r => shortLocation(r.origin) },
    { key: 'buyer', header: 'Comprador', render: r => r.buyer_name },
    { key: 'recipient', header: 'Destinatario', render: r => r.recipient_name },
    { key: 'amount', header: 'Monto', cellClassName: 'tabular-nums', render: r => formatMoney(r.amount_cents) },
    {
      key: 'treatments',
      header: 'Tratamientos',
      cellClassName: 'text-warm-gray-500 text-xs',
      render: r => r.gift_treatment_names?.length ? formatTreatmentNames(r.gift_treatment_names) : '—',
    },
    {
      key: 'balance',
      header: 'Saldo Mindbody',
      render: r => (
        <>
          {balance(r) ? <span className="tabular-nums">{balance(r)}</span> : <span className="text-warm-gray-500">—</span>}
          {r.mindbody_synced_at && (
            <div className="text-[10px] text-warm-gray-500">{formatDate(r.mindbody_synced_at)}</div>
          )}
        </>
      ),
    },
    {
      key: 'issued',
      header: 'Emitida',
      cellClassName: 'text-warm-gray-500',
      render: r => formatDate(r.issued_at),
    },
    {
      key: 'status',
      header: 'Estado',
      render: r => {
        const st = statusLabel(r)
        return <StatusPill tone={st.tone}>{st.label}</StatusPill>
      },
    },
    {
      key: 'actions',
      header: '',
      srHeader: 'Acciones',
      align: 'right',
      render: r => (
        <div className="flex items-center gap-1 justify-end">
          {syncButton(r, 'h-11 w-11 flex items-center justify-center rounded-lg text-warm-gray-500 hover:text-dark hover:bg-beige disabled:opacity-50')}
          {isEditable(r) && (
            <Link
              href={`/admin/giftcards/issued/${r.id}/edit`}
              title="Editar"
              aria-label={`Editar ${r.serial}`}
              className="h-11 w-11 flex items-center justify-center rounded-lg text-warm-gray-500 hover:text-dark hover:bg-beige"
            >
              <Pencil className="h-5 w-5" />
            </Link>
          )}
          <Link
            href={`/admin/giftcards/issued/${r.id}/print`}
            title="Imprimir etiqueta"
            aria-label={`Imprimir etiqueta de ${r.serial}`}
            className="h-11 w-11 flex items-center justify-center rounded-lg text-warm-gray-500 hover:text-dark hover:bg-beige"
          >
            <Printer className="h-5 w-5" />
          </Link>
        </div>
      ),
    },
  ]

  const mobileCard = (row: IssuedRow) => {
    const st = statusLabel(row)
    return (
      <>
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => toggleDetail(row.id)}
            aria-expanded={expandedId === row.id}
            className="font-mono text-lg font-semibold text-dark break-all underline decoration-beige-400 underline-offset-2 text-left"
          >
            {row.serial}
            {isPrivilege(row) && <PrivilegeTag />}
          </button>
          <StatusPill tone={st.tone}>{st.label}</StatusPill>
        </div>
        <div className="mt-1 text-2xl font-bold text-dark tabular-nums">
          {formatMoney(row.amount_cents)}
          {balance(row) && (
            <span className="ml-2 text-sm font-body font-normal text-warm-gray-500">
              saldo {balance(row)}
            </span>
          )}
        </div>
        <dl className="mt-3 space-y-1">
          <CardField label="Para">{row.recipient_name}</CardField>
          <CardField label="Origen">{shortLocation(row.origin)}</CardField>
          <CardField label="Compró">{row.buyer_name}</CardField>
          <CardField label="Emitida">{formatDate(row.issued_at)}</CardField>
          {row.gift_treatment_names?.length ? (
            <CardField label="Incluye">{formatTreatmentNames(row.gift_treatment_names)}</CardField>
          ) : null}
        </dl>
        <div className="mt-4 flex items-center gap-2">
          <Link href={`/admin/giftcards/issued/${row.id}/print`} className="flex-1">
            <Button size="sm" className="w-full min-h-[44px]" leftIcon={<Printer className="h-4 w-4" />}>
              Imprimir
            </Button>
          </Link>
          {isEditable(row) && (
            <Link
              href={`/admin/giftcards/issued/${row.id}/edit`}
              aria-label={`Editar ${row.serial}`}
              className="h-11 w-11 shrink-0 flex items-center justify-center rounded-lg border border-beige-400 text-warm-gray-500 hover:text-dark hover:bg-beige"
            >
              <Pencil className="h-5 w-5" />
            </Link>
          )}
          {syncButton(row, 'h-11 w-11 shrink-0 flex items-center justify-center rounded-lg border border-beige-400 text-warm-gray-500 hover:text-dark hover:bg-beige disabled:opacity-50')}
        </div>
      </>
    )
  }

  return (
    <div>
      <div className="mb-6">
        <Link
          href="/admin/giftcards"
          className="inline-flex items-center gap-1 min-h-[44px] text-sm text-warm-gray-500 hover:text-dark"
        >
          <ArrowLeft className="h-4 w-4" /> Gift Cards
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 bg-gold/10 rounded-lg">
                <Gift className="h-6 w-6 text-gold-700" />
              </div>
              <h1 className="text-3xl font-display font-semibold text-dark">Gift Cards Emitidas</h1>
            </div>
            <p className="text-warm-gray-500">
              Busca por serial, comprador o destinatario. &quot;Sincronizar&quot; consulta el saldo actual en Mindbody.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/admin/giftcards/manual">
              <Button variant="outline" leftIcon={<BookOpen className="h-4 w-4" />}>Manual</Button>
            </Link>
            <Link href="/admin/giftcards/issue">
              <Button leftIcon={<Plus className="h-4 w-4" />}>Emitir Nueva</Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Only the search box is sticky. The pills are set-and-forget, and on a
          phone a sticky block tall enough to hold them leaves room for barely
          one result. */}
      <div className="sticky top-14 lg:top-0 z-20 -mx-4 px-4 lg:-mx-8 lg:px-8 py-3 bg-beige-100/95 backdrop-blur-sm border-b border-beige-300">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-warm-gray-400 pointer-events-none" />
          {/* [&::-webkit-search-cancel-button]:hidden — the native clear button
              would otherwise sit right beside our own X. */}
          <input
            ref={searchRef}
            type="search"
            inputMode="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar serial, nombre, correo, teléfono, mensaje…"
            aria-label="Buscar gift cards"
            className="w-full min-h-[44px] pl-10 pr-10 py-2 rounded-lg border border-beige-400 bg-white text-dark placeholder:text-warm-gray-400 focus:outline-none focus:ring-2 focus:ring-gold-500 focus:border-gold [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(''); searchRef.current?.focus() }}
              aria-label="Limpiar búsqueda"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-11 w-11 flex items-center justify-center text-warm-gray-500 hover:text-dark rounded-lg"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

      </div>

      <div className="space-y-3 my-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Estado">
          {STATUS_FILTERS.map(f => (
            <Pill key={f.key} active={status === f.key} onClick={() => { setStatus(f.key); setPage(1) }}>
              {f.label}
            </Pill>
          ))}
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Tipo de tarjeta">
          {KIND_FILTERS.map(f => (
            <Pill key={f.key} active={kind === f.key} onClick={() => { setKind(f.key); setPage(1) }}>
              {f.label}
            </Pill>
          ))}
        </div>

        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold text-warm-gray-500">
          Origen
          <select
            value={shownOrigin}
            onChange={e => { setOrigin(e.target.value); setPage(1) }}
            className="min-h-[44px] rounded-lg border border-beige-400 bg-white px-3 text-dark font-normal focus:outline-none focus:ring-2 focus:ring-gold-500 focus:border-gold"
          >
            <option value="all">Todas</option>
            {origins.map(o => (
              <option key={o.id} value={o.id}>{shortLocation(o.label)}</option>
            ))}
          </select>
        </label>

        <div className="flex flex-wrap items-center gap-3 text-sm text-warm-gray-500">
          <span aria-live="polite">
            {loading
              ? 'Buscando…'
              : total === 0
                ? 'Sin resultados'
                : `Mostrando ${firstOnPage}–${lastOnPage} de ${total}`}
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-gold-700 hover:underline font-medium"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-white border border-beige-300 text-dark text-sm" role="status">
          {toast}
        </div>
      )}


      <AdminTable
        expandedKey={expandedId}
        renderExpanded={renderExpanded}
        rows={rows}
        columns={columns}
        rowKey={row => row.id}
        mobileCard={mobileCard}
        loading={loading}
        error={error}
        stickyFirstColumn
        empty={hasFilters
          ? 'Ninguna Gift Card coincide con los filtros.'
          : 'Aún no se han emitido Gift Cards.'}
      />

      {totalPages > 1 && (
        <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Paginación">
              <button
                type="button"
                onClick={() => setPage(p => Math.max(p - 1, 1))}
                disabled={page <= 1}
                className="inline-flex items-center gap-1 min-h-[44px] px-4 rounded-lg border border-beige-400 bg-white text-dark hover:bg-beige disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-4 w-4" /> Anterior
              </button>
              <span className="text-sm text-warm-gray-500 tabular-nums">
                Página {page} de {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage(p => Math.min(p + 1, totalPages))}
                disabled={page >= totalPages}
                className="inline-flex items-center gap-1 min-h-[44px] px-4 rounded-lg border border-beige-400 bg-white text-dark hover:bg-beige disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Siguiente <ChevronRight className="h-4 w-4" />
              </button>
            </nav>
      )}
    </div>
  )
}
