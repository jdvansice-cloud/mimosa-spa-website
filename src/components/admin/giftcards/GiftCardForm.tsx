'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2, Plus, Minus, X, ChevronRight, ChevronDown, Gift, Save, Crown } from 'lucide-react'
import { Button, Card, CardHeader, CardTitle, CardContent } from '@/components/ui'
import { ClientLookupInput, type ClientSuggestion } from '@/components/admin/ClientLookupInput'
import type { GiftCardDetailData } from './GiftCardDetail'
import { collapseTreatmentNames, expandTreatmentLines, type TreatmentLine } from '@/lib/giftcards/treatments'
import {
  PRIVILEGE_BEARER, PRIVILEGE_FORMAT, isPrivilege, hasPrivilegeSeries, previewPrivilegeSerial,
  privilegeAmountError, privilegeDiscountPercent, type PrivilegeSeries,
  PRIVILEGE_DENOMINATIONS_CENTS, PRIVILEGE_KNOWN_PRICES_CENTS, formatPrivilegeValue,
} from '@/lib/giftcards/privilege'

/**
 * The gift card form, shared by "Emitir" (create) and "Editar" (edit — only
 * while the card is still Emitida). One form so the two screens can never
 * drift apart in fields or validation.
 */

interface Treatment {
  mindbody_service_id: number
  service_name: string
  price: number
  program_id: number | null
  category: string | null
}

type TreatmentGroup = 'body' | 'facial' | 'addon'

interface ActivePromo {
  id: string
  title_es: string
  services: string[]
  price: number
}

const GROUP_LABEL: Record<TreatmentGroup, string> = {
  body: 'Masajes',
  facial: 'Faciales',
  addon: 'Extras y adicionales',
}

interface TreatmentsResponse {
  data: Treatment[]
  grouped: Record<TreatmentGroup, Treatment[]>
  count: number
}

interface LocationConfig extends PrivilegeSeries {
  id: string
  mindbody_location_id: number
  location_name: string
  prefix: string
  serial_length: number
  next_sequence_value: number
  is_active: boolean
}

interface MeResponse {
  locationConfigId: string | null
  locationName: string | null
  isSuperAdmin: boolean
}

type AmountMode = 'amount' | 'treatments' | 'privilege'

const DEFAULT_ITBMS_PERCENT = 7

export interface GiftCardFormPayload {
  gift_card_serial_config_id: string
  buyer_name: string
  buyer_mindbody_client_id: number | null
  buyer_email: string | null
  buyer_phone: string | null
  recipient_name: string
  recipient_mindbody_client_id: number | null
  recipient_email: string | null
  amount_cents: number
  gift_treatment_names: string[] | null
  base_amount_cents: number | null
  tax_cents: number | null
  message: string | null
  print_amount: boolean
  print_message: boolean
  print_recipient: boolean
  print_treatments: boolean
  notes: string | null
  promotion_id: string | null
  promotion_name: string | null
  /** 'privilege' mints from the location's Privilege series. */
  format: 'gift_card' | 'privilege'
  /** Privilege only: the discounted price; amount_cents is the card's value. */
  sale_amount_cents: number | null
}

function formatMoney(cents: number | null | undefined): string {
  if (cents == null) return '—'
  return `$${(cents / 100).toFixed(2)}`
}

function toCents(value: string): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.round(n * 100)
}

/** ITBMS % as stored on the card (tax/base), for re-hydrating an edit. */
function initialItbms(card: GiftCardDetailData | undefined): string {
  if (card?.base_amount_cents && card.tax_cents != null && card.base_amount_cents > 0) {
    const pct = (card.tax_cents / card.base_amount_cents) * 100
    return String(Math.round(pct * 100) / 100)
  }
  return String(DEFAULT_ITBMS_PERCENT)
}

/** − n + control sized for the front-desk touchscreen. */
function QtyStepper({ qty, label, onChange }: { qty: number; label: string; onChange: (q: number) => void }) {
  return (
    <div
      className="inline-flex shrink-0 items-center rounded-lg border border-beige-300 bg-white"
      role="group"
      aria-label={`Cantidad de ${label}`}
    >
      <button
        type="button"
        onClick={() => onChange(qty - 1)}
        className="h-9 w-9 flex items-center justify-center rounded-l-lg text-warm-gray-500 hover:text-dark hover:bg-beige-50"
        aria-label="Menos"
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className="w-8 text-center font-semibold text-dark tabular-nums" aria-live="polite">{qty}</span>
      <button
        type="button"
        onClick={() => onChange(qty + 1)}
        className="h-9 w-9 flex items-center justify-center rounded-r-lg text-warm-gray-500 hover:text-dark hover:bg-beige-50"
        aria-label="Más"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  )
}

export function GiftCardForm({
  mode,
  initial,
  submitLabel,
  onSubmit,
}: {
  mode: 'create' | 'edit'
  /** The card being edited. Ignored in create mode. */
  initial?: GiftCardDetailData
  submitLabel: string
  onSubmit: (payload: GiftCardFormPayload) => Promise<void>
}) {
  const isEdit = mode === 'edit'

  // Scope (location restriction) + available locations — create mode only;
  // an edit keeps the card's own location.
  const [me, setMe] = useState<MeResponse | null>(null)
  const [locations, setLocations] = useState<LocationConfig[]>([])
  const [scopeLoading, setScopeLoading] = useState(!isEdit)
  const [scopeError, setScopeError] = useState<string | null>(null)
  const [configId, setConfigId] = useState<string>(initial?.gift_card_serial_config_id ?? '')

  // Mindbody treatments (loaded lazily when treatments mode is opened)
  const [services, setServices] = useState<Treatment[] | null>(null)
  const [groupedServices, setGroupedServices] = useState<Record<TreatmentGroup, Treatment[]>>({
    body: [], facial: [], addon: [],
  })
  const [servicesLoading, setServicesLoading] = useState(false)
  const [servicesError, setServicesError] = useState<string | null>(null)

  // A card's kind is fixed once issued (its serial belongs to that series),
  // so an edit opens in the card's own mode and can't cross over.
  const editingPrivilege = isEdit && isPrivilege(initial)
  const [amountMode, setAmountMode] = useState<AmountMode>(
    isPrivilege(initial) ? 'privilege' : initial?.gift_treatment_names?.length ? 'treatments' : 'amount',
  )
  const [openAmount, setOpenAmount] = useState(
    initial ? (initial.amount_cents / 100).toFixed(2) : '',
  )
  // Privilege: what the card is worth vs. what the buyer pays for it.
  const [privilegeValue, setPrivilegeValue] = useState(
    isPrivilege(initial) && initial ? (initial.amount_cents / 100).toFixed(2) : '',
  )
  const [privilegePrice, setPrivilegePrice] = useState(
    isPrivilege(initial) && initial?.sale_amount_cents ? (initial.sale_amount_cents / 100).toFixed(2) : '',
  )
  // Selected catalog treatments with quantities — a couple's card carries
  // the same massage twice, a group's three times. Insertion order is kept
  // so the label lists them in the order staff added them.
  const [selectedLines, setSelectedLines] = useState<Array<{ id: number; qty: number }>>([])
  // Treatment names on an edited card that no longer match the catalog
  // (renamed or retired). They still print; they just carry no price.
  const [extraLines, setExtraLines] = useState<TreatmentLine[]>([])
  // Names waiting to be resolved against the catalog once it loads.
  const [pendingNames, setPendingNames] = useState<string[] | null>(
    initial?.gift_treatment_names?.length ? initial.gift_treatment_names : null,
  )
  const [itbmsPercent, setItbmsPercent] = useState(initialItbms(initial))
  const [treatmentsSearch, setTreatmentsSearch] = useState('')
  // Categories start COLLAPSED — reception scans headers, opens the one they
  // need. An active search overrides this and shows only matching items.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [promos, setPromos] = useState<ActivePromo[]>([])
  const [promosLoaded, setPromosLoaded] = useState(false)
  const [promosOpen, setPromosOpen] = useState(false)
  const [selectedPromo, setSelectedPromo] = useState<ActivePromo | null>(null)

  useEffect(() => {
    fetch('/api/promotions')
      .then(r => r.json())
      .then(d => {
        const rows = (Array.isArray(d) ? d : d.data ?? []) as Array<Record<string, unknown>>
        setPromos(rows.map(r => ({
          id: String(r.id),
          title_es: String(r.title_es ?? ''),
          services: Array.isArray(r.services) ? (r.services as string[]) : [],
          price: Number(r.price) || 0,
        })).filter(p => p.price > 0))
      })
      .catch(() => { /* promos are optional — the picker still works without them */ })
      .finally(() => setPromosLoaded(true))
  }, [])

  const [buyerName, setBuyerName] = useState(initial?.buyer_name ?? '')
  // Set only by picking from the lookup; any manual edit of the name clears
  // it, so a card never claims a Mindbody identity the staff typed over.
  const [buyerClientId, setBuyerClientId] = useState<number | null>(initial?.buyer_mindbody_client_id ?? null)
  const [buyerEmail, setBuyerEmail] = useState(initial?.buyer_email ?? '')
  const [buyerPhone, setBuyerPhone] = useState(initial?.buyer_phone ?? '')
  const [recipientName, setRecipientName] = useState(initial?.recipient_name ?? '')
  const [recipientClientId, setRecipientClientId] = useState<number | null>(initial?.recipient_mindbody_client_id ?? null)
  const [recipientEmail, setRecipientEmail] = useState(initial?.recipient_email ?? '')
  const [message, setMessage] = useState(initial?.message ?? '')
  const [staffNote, setStaffNote] = useState(initial?.notes ?? '')
  const [printAmount, setPrintAmount] = useState(initial?.print_amount ?? true)
  const [printMessage, setPrintMessage] = useState(initial?.print_message ?? true)
  const [printTreatments, setPrintTreatments] = useState(initial?.print_treatments ?? true)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Load my scope + the location configs I can use (create mode).
  useEffect(() => {
    if (isEdit) return
    let cancelled = false
    ;(async () => {
      try {
        const [meRes, cfgRes] = await Promise.all([
          fetch('/api/admin/giftcards/me'),
          fetch('/api/admin/giftcards/config'),
        ])
        const meData = await meRes.json()
        const cfgData = await cfgRes.json()
        if (!meRes.ok) throw new Error(meData?.error || 'Error al cargar permisos')
        if (!cfgRes.ok) throw new Error(cfgData?.error || 'Error al cargar ubicaciones')
        if (cancelled) return

        const meTyped: MeResponse = meData
        const activeConfigs: LocationConfig[] = (cfgData.data ?? []).filter((c: LocationConfig) => c.is_active)

        setMe(meTyped)
        setLocations(activeConfigs)

        // Location-restricted admins: lock to their config.
        // Super admins: preselect the only one if there's just one.
        if (meTyped.locationConfigId) {
          setConfigId(meTyped.locationConfigId)
        } else if (activeConfigs.length === 1) {
          setConfigId(activeConfigs[0].id)
        }
      } catch (e) {
        if (!cancelled) setScopeError(e instanceof Error ? e.message : 'Error')
      } finally {
        if (!cancelled) setScopeLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [isEdit])

  // Lazy load treatments from Supabase (treatment_settings) when entering
  // treatments mode. This is the same source the public menu + booking app
  // use, so it stays consistent with what staff sees elsewhere.
  //
  // NOTE: servicesLoading is intentionally NOT in the dep array — including
  // it would cause this effect to re-run after we flip the flag to true,
  // cancelling the in-flight fetch and leaving the spinner stuck on.
  useEffect(() => {
    if (amountMode !== 'treatments' || services !== null) return
    let cancelled = false
    setServicesLoading(true)
    setServicesError(null)
    ;(async () => {
      try {
        // Addons are hidden from the public menu but sold at the desk —
        // ask for them explicitly.
        const res = await fetch('/api/admin/giftcards/treatments?includeHiddenAddons=true')
        const data = await res.json() as TreatmentsResponse | { error?: string }
        if (!res.ok) {
          throw new Error('error' in data && data.error ? data.error : 'Error al cargar tratamientos')
        }
        if (!cancelled) {
          const typed = data as TreatmentsResponse
          setServices(typed.data ?? [])
          setGroupedServices(typed.grouped ?? { body: [], facial: [], addon: [] })
        }
      } catch (e) {
        if (!cancelled) setServicesError(e instanceof Error ? e.message : 'Error al cargar tratamientos')
      } finally {
        if (!cancelled) setServicesLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountMode, services])

  // Edit mode: the card stores treatment NAMES; map them back onto catalog
  // entries (and the promo, if it still exists) once both have loaded.
  useEffect(() => {
    if (!pendingNames || services === null || !promosLoaded) return
    const names = [...pendingNames]
    const promo = initial?.promotion_id ? promos.find(p => p.id === initial.promotion_id) ?? null : null
    if (promo) {
      setSelectedPromo(promo)
      // The promo contributes exactly one of each of its services; any
      // further repetition was added on top and must survive the round trip.
      for (const svc of promo.services) {
        const i = names.indexOf(svc)
        if (i >= 0) names.splice(i, 1)
      }
    }
    const lines: Array<{ id: number; qty: number }> = []
    const extras: TreatmentLine[] = []
    for (const line of collapseTreatmentNames(names)) {
      const s = services.find(x => x.service_name === line.name)
      if (s) lines.push({ id: s.mindbody_service_id, qty: line.qty })
      else extras.push(line)
    }
    setSelectedLines(lines)
    setExtraLines(extras)
    setPendingNames(null)
  }, [pendingNames, services, promosLoaded, promos, initial])

  const selectedTreatments = useMemo(
    () => selectedLines
      .map(l => ({ qty: l.qty, treatment: services?.find(s => s.mindbody_service_id === l.id) }))
      .filter((x): x is { qty: number; treatment: Treatment } => !!x.treatment),
    [selectedLines, services],
  )
  const selectedIds = useMemo(() => selectedLines.map(l => l.id), [selectedLines])

  const treatmentSubtotalCents = useMemo(
    () =>
      selectedTreatments.reduce((acc, { treatment, qty }) => acc + Math.round(treatment.price * 100) * qty, 0) +
      (selectedPromo ? Math.round(selectedPromo.price * 100) : 0),
    [selectedTreatments, selectedPromo],
  )

  const treatmentItbmsCents = useMemo(() => {
    const pct = Number(itbmsPercent)
    if (!Number.isFinite(pct)) return 0
    return Math.round(treatmentSubtotalCents * pct / 100)
  }, [treatmentSubtotalCents, itbmsPercent])

  const treatmentTotalCents = treatmentSubtotalCents + treatmentItbmsCents

  // Privilege is a bearer card with benefits, not a gift: the form drops the
  // recipient and the dedication while this mode is selected.
  const privilegeMode = amountMode === 'privilege'
  const privilegeValueCents = toCents(privilegeValue)
  const privilegePriceCents = toCents(privilegePrice)
  const privilegeDiscount = privilegeDiscountPercent(privilegeValueCents, privilegePriceCents)
  /**
   * Privilege cards only exist in fixed denominations. Picking one fills the
   * agreed price when there is one; otherwise it clears the price, so a
   * figure typed for another denomination never rides along by accident.
   */
  const selectDenomination = (cents: number) => {
    setPrivilegeValue((cents / 100).toFixed(2))
    const known = PRIVILEGE_KNOWN_PRICES_CENTS[cents]
    setPrivilegePrice(known ? (known / 100).toFixed(2) : '')
  }

  const computedAmountCents = useMemo(() => {
    if (amountMode === 'treatments') return treatmentTotalCents
    if (amountMode === 'privilege') return privilegeValueCents
    return toCents(openAmount)
  }, [amountMode, treatmentTotalCents, openAmount, privilegeValueCents])

  // Privilege needs the location's own series. If staff switch to a location
  // without one, fall back rather than leave an option they can't submit.
  const selectedConfig = locations.find(l => l.id === configId)
  const privilegeAvailable = isEdit ? editingPrivilege : hasPrivilegeSeries(selectedConfig)
  useEffect(() => {
    if (!isEdit && amountMode === 'privilege' && configId && !scopeLoading && !privilegeAvailable) {
      setAmountMode('amount')
    }
  }, [isEdit, amountMode, configId, scopeLoading, privilegeAvailable])

  // Three fixed buckets in display order (Body / Facial / Addon).
  // Filter out already-selected rows and apply the search query.
  const groupOrder: TreatmentGroup[] = ['body', 'facial', 'addon']
  const visibleGroups = useMemo(() => {
    const query = treatmentsSearch.trim().toLowerCase()
    return groupOrder
      .map(g => ({
        group: g,
        items: (groupedServices[g] ?? [])
          .filter(s => !selectedIds.includes(s.mindbody_service_id))
          .filter(s => !query || s.service_name.toLowerCase().includes(query)),
      }))
      .filter(g => g.items.length > 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedServices, selectedIds, treatmentsSearch])

  const addTreatment = (id: number) => {
    setSelectedLines(prev => prev.some(l => l.id === id)
      ? prev.map(l => (l.id === id ? { ...l, qty: l.qty + 1 } : l))
      : [...prev, { id, qty: 1 }])
  }
  const removeTreatment = (id: number) => {
    setSelectedLines(prev => prev.filter(l => l.id !== id))
  }
  /** Quantity stepper; 0 removes the line, 20 is a sanity cap for groups. */
  const setTreatmentQty = (id: number, qty: number) => {
    if (qty <= 0) return removeTreatment(id)
    setSelectedLines(prev => prev.map(l => (l.id === id ? { ...l, qty: Math.min(qty, 20) } : l)))
  }
  const setExtraQty = (name: string, qty: number) => {
    setExtraLines(prev => qty <= 0
      ? prev.filter(l => l.name !== name)
      : prev.map(l => (l.name === name ? { ...l, qty: Math.min(qty, 20) } : l)))
  }

  const hasTreatments = selectedTreatments.length > 0 || extraLines.length > 0

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!configId) return setError('Selecciona una ubicación')
    if (!buyerName.trim()) return setError('Nombre del comprador requerido')
    if (!privilegeMode && !recipientName.trim()) return setError('Nombre del destinatario requerido')
    if (amountMode === 'privilege') {
      if (!privilegeValueCents) return setError('Elige la denominación de la tarjeta')
      const problem = privilegeAmountError(privilegeValueCents, privilegePriceCents)
      if (problem) return setError(problem)
    } else if (computedAmountCents <= 0) {
      return setError(amountMode === 'treatments'
        ? 'Selecciona al menos un tratamiento'
        : 'Monto inválido')
    }

    // A promo counts as treatments: a card built from a promo alone must
    // still carry (and print) the promo's included treatments.
    const includeTreatments =
      amountMode === 'treatments' && (hasTreatments || !!selectedPromo)

    const payload: GiftCardFormPayload = {
      gift_card_serial_config_id: configId,
      buyer_name: buyerName.trim(),
      buyer_mindbody_client_id: buyerClientId,
      buyer_email: buyerEmail.trim() || null,
      buyer_phone: buyerPhone.trim() || null,
      recipient_name: privilegeMode ? PRIVILEGE_BEARER : recipientName.trim(),
      recipient_mindbody_client_id: privilegeMode ? null : recipientClientId,
      recipient_email: privilegeMode ? null : recipientEmail.trim() || null,
      amount_cents: computedAmountCents,
      // Quantity is encoded as repetition (["Masaje", "Masaje"]) — the
      // storage column stays a plain string[] and every reader collapses it
      // back to "2× Masaje" via formatTreatmentNames().
      gift_treatment_names: includeTreatments
        ? [
            ...(selectedPromo?.services ?? []),
            ...expandTreatmentLines(selectedTreatments.map(({ treatment, qty }) => ({ name: treatment.service_name, qty }))),
            ...expandTreatmentLines(extraLines),
          ]
        : null,
      base_amount_cents: includeTreatments ? treatmentSubtotalCents : null,
      tax_cents: includeTreatments ? treatmentItbmsCents : null,
      message: privilegeMode ? null : message.trim() || null,
      print_amount: printAmount,
      print_message: privilegeMode ? false : printMessage,
      print_recipient: false,
      print_treatments: includeTreatments && printTreatments,
      notes: staffNote.trim() || null,
      // A promo only belongs to a treatments card; switching modes drops it.
      promotion_id: includeTreatments ? selectedPromo?.id ?? null : null,
      promotion_name: includeTreatments ? selectedPromo?.title_es ?? null : null,
      format: amountMode === 'privilege' ? PRIVILEGE_FORMAT : 'gift_card',
      sale_amount_cents: amountMode === 'privilege' ? privilegePriceCents : null,
    }

    setSubmitting(true)
    try {
      await onSubmit(payload)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al guardar')
      setSubmitting(false)
    }
  }

  if (scopeLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-gold" />
      </div>
    )
  }

  if (scopeError) {
    return <div className="p-8 text-red-600">{scopeError}</div>
  }

  const isLocationLocked = !!me?.locationConfigId

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Location picker — super admin, create mode only */}
      {!isEdit && !isLocationLocked && (
        <Card variant="default" padding="md">
          <CardHeader><CardTitle>Ubicación</CardTitle></CardHeader>
          <CardContent>
            {locations.length === 0 ? (
              <div className="text-sm text-warm-gray-500">
                No hay ubicaciones activas.{' '}
                <Link href="/admin/giftcards/config" className="text-gold hover:underline">
                  Crear una ubicación
                </Link>
              </div>
            ) : (
              <select
                className="input"
                value={configId}
                onChange={e => setConfigId(e.target.value)}
                required
              >
                <option value="">— Selecciona una ubicación —</option>
                {locations.map(loc => (
                  <option key={loc.id} value={loc.id}>
                    {loc.location_name} ({loc.prefix})
                  </option>
                ))}
              </select>
            )}
            {selectedConfig && (
              <div className="text-xs text-warm-gray-500 mt-2">
                Prefijo: <span className="font-mono text-dark">{selectedConfig.prefix}</span>
                {' · '}Próximo serial:{' '}
                <span className="font-mono text-dark">
                  {selectedConfig.prefix}
                  {String(selectedConfig.next_sequence_value).padStart(selectedConfig.serial_length, '0')}
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Step 1: amount */}
      <Card variant="default" padding="md">
        <CardHeader><CardTitle>1. Monto</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {editingPrivilege ? (
            <div className="flex items-center gap-3 rounded-lg border-2 border-gold bg-gold/5 p-4">
              <Crown className="h-5 w-5 text-gold-700 shrink-0" />
              <div>
                <div className="font-medium text-dark">Tarjeta Privilege</div>
                <div className="text-sm text-warm-gray-500">El tipo de tarjeta no cambia al editar: su serial pertenece a la serie Privilege.</div>
              </div>
            </div>
          ) : (
          <div className={`grid gap-3 ${isEdit ? 'md:grid-cols-2' : 'md:grid-cols-3'}`}>
            <label className={`flex gap-3 p-4 rounded-lg border-2 cursor-pointer ${amountMode === 'amount' ? 'border-gold bg-gold/5' : 'border-beige-300'}`}>
              <input
                type="radio"
                name="amountMode"
                checked={amountMode === 'amount'}
                onChange={() => setAmountMode('amount')}
                className="mt-1"
              />
              <div>
                <div className="font-medium text-dark">Monto directo</div>
                <div className="text-sm text-warm-gray-500">Ingresa el valor de la tarjeta.</div>
              </div>
            </label>
            <label className={`flex gap-3 p-4 rounded-lg border-2 cursor-pointer ${amountMode === 'treatments' ? 'border-gold bg-gold/5' : 'border-beige-300'}`}>
              <input
                type="radio"
                name="amountMode"
                checked={amountMode === 'treatments'}
                onChange={() => setAmountMode('treatments')}
                className="mt-1"
              />
              <div>
                <div className="font-medium text-dark">Por tratamientos</div>
                <div className="text-sm text-warm-gray-500">Suma tratamientos + ITBMS — referencia para el cliente.</div>
              </div>
            </label>
            {!isEdit && (
              <label
                className={`flex gap-3 p-4 rounded-lg border-2 ${
                  !privilegeAvailable
                    ? 'border-beige-200 bg-beige-50 cursor-not-allowed'
                    : amountMode === 'privilege' ? 'border-gold bg-gold/5 cursor-pointer' : 'border-beige-300 cursor-pointer'
                }`}
              >
                <input
                  type="radio"
                  name="amountMode"
                  checked={amountMode === 'privilege'}
                  onChange={() => setAmountMode('privilege')}
                  disabled={!privilegeAvailable}
                  className="mt-1"
                />
                <div>
                  <div className={`font-medium flex items-center gap-1.5 ${privilegeAvailable ? 'text-dark' : 'text-warm-gray-500'}`}>
                    <Crown className="h-4 w-4 text-gold-700" /> Privilege
                  </div>
                  <div className="text-sm text-warm-gray-500">
                    {privilegeAvailable
                      ? 'Tarjeta de beneficios al portador, no un regalo — serie propia.'
                      : configId
                        ? 'Esta ubicación aún no tiene serie Privilege configurada.'
                        : 'Selecciona una ubicación primero.'}
                  </div>
                </div>
              </label>
            )}
          </div>
          )}

          {amountMode === 'privilege' ? (
            <div className="space-y-4">
              <div>
                <div className="label" id="privilege-denomination-label">
                  Denominación <span className="text-red-500">*</span>
                </div>
                <div className="flex flex-wrap gap-3" role="radiogroup" aria-labelledby="privilege-denomination-label">
                  {PRIVILEGE_DENOMINATIONS_CENTS.map(cents => {
                    const selected = privilegeValueCents === cents
                    return (
                      <button
                        key={cents}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => selectDenomination(cents)}
                        className={`min-w-[8rem] rounded-lg border-2 px-5 py-3 text-xl font-semibold tabular-nums ${
                          selected ? 'border-gold bg-gold/5 text-dark' : 'border-beige-300 bg-white text-dark hover:bg-beige-50'
                        }`}
                      >
                        {formatPrivilegeValue(cents)}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-2 text-xs text-warm-gray-500">
                  Valor de la tarjeta: el saldo que usa quien la presente. Es lo que se imprime y lo que se carga en Mindbody.
                </p>
              </div>

              <div className="max-w-xs">
                <label className="label" htmlFor="privilege-price">Precio de venta (USD) <span className="text-red-500">*</span></label>
                <input
                  id="privilege-price"
                  type="number"
                  step="0.01"
                  min="0"
                  className="input"
                  value={privilegePrice}
                  onChange={e => setPrivilegePrice(e.target.value)}
                  required
                />
                <p className="mt-1 text-xs text-warm-gray-500">Lo que paga el comprador. Nunca se imprime en la etiqueta.</p>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {privilegeDiscount != null ? (
                  <span className="text-sm text-dark">
                    Descuento <span className="font-semibold">{privilegeDiscount}%</span>
                    <span className="text-warm-gray-500"> · el cliente ahorra {formatMoney(privilegeValueCents - privilegePriceCents)}</span>
                  </span>
                ) : privilegeValueCents > 0 && privilegePriceCents > 0 ? (
                  <span className="text-sm text-red-600">El precio de venta debe ser menor que el valor.</span>
                ) : null}
              </div>

              {!isEdit && previewPrivilegeSerial(selectedConfig) && (
                <p className="text-xs text-warm-gray-500">
                  Serie Privilege de esta ubicación · próximo serial{' '}
                  <span className="font-mono text-dark">{previewPrivilegeSerial(selectedConfig)}</span>
                </p>
              )}
            </div>
          ) : amountMode === 'amount' ? (
            <div className="max-w-xs">
              <label className="label">Monto (USD) <span className="text-red-500">*</span></label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input"
                value={openAmount}
                onChange={e => setOpenAmount(e.target.value)}
                required
              />
            </div>
          ) : (
            <div className="space-y-4">
              {/* Selected treatments */}
              <div>
                <div className="text-xs uppercase tracking-widest text-warm-gray-500 mb-2">
                  Tratamientos seleccionados
                </div>
                {selectedPromo && (
                  <div className="mb-2 flex items-start justify-between rounded-lg border border-gold/40 bg-gold/5 px-3 py-2 text-sm">
                    <div className="flex-1">
                      <div className="text-dark font-medium">{selectedPromo.title_es}
                        <span className="ml-2 text-[10px] uppercase tracking-wide text-gold-700 bg-gold/10 rounded px-1.5 py-0.5">Promo</span>
                      </div>
                      {selectedPromo.services.length > 0 && (
                        <div className="text-xs text-warm-gray-500 mt-0.5">{selectedPromo.services.join(' · ')}</div>
                      )}
                    </div>
                    <div className="text-dark font-medium mr-3">${selectedPromo.price.toFixed(2)}</div>
                    <button type="button" onClick={() => setSelectedPromo(null)}
                      className="p-1 text-warm-gray-500 hover:text-red-500" aria-label="Quitar promoción">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
                {!hasTreatments && !selectedPromo ? (
                  <div className="text-sm text-warm-gray-500 italic">
                    {pendingNames ? 'Cargando tratamientos de la tarjeta…' : 'Ninguno todavía.'}
                  </div>
                ) : (
                  <ul className="divide-y divide-beige-200 border border-beige-200 rounded-lg overflow-hidden">
                    {selectedTreatments.map(({ treatment: s, qty }) => (
                      <li key={s.mindbody_service_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div className="flex-1 min-w-0">
                          <div className="text-dark">{s.service_name}</div>
                          <div className="text-xs text-warm-gray-500">
                            {s.category ? `${s.category} · ` : ''}${s.price.toFixed(2)} c/u
                          </div>
                        </div>
                        <QtyStepper qty={qty} label={s.service_name} onChange={q => setTreatmentQty(s.mindbody_service_id, q)} />
                        <div className="w-20 text-right text-dark font-medium tabular-nums">${(s.price * qty).toFixed(2)}</div>
                        <button
                          type="button"
                          onClick={() => removeTreatment(s.mindbody_service_id)}
                          className="p-1 text-warm-gray-500 hover:text-red-500"
                          aria-label={`Quitar ${s.service_name}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                    {extraLines.map(line => (
                      <li key={line.name} className="flex items-center justify-between gap-3 px-3 py-2 text-sm bg-amber-50">
                        <div className="flex-1 min-w-0">
                          <div className="text-dark">{line.name}</div>
                          <div className="text-xs text-amber-700">No está en el catálogo actual — se imprime, pero no suma al monto.</div>
                        </div>
                        <QtyStepper qty={line.qty} label={line.name} onChange={q => setExtraQty(line.name, q)} />
                        <button
                          type="button"
                          onClick={() => setExtraQty(line.name, 0)}
                          className="p-1 text-warm-gray-500 hover:text-red-500"
                          aria-label={`Quitar ${line.name}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Picker */}
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-2">
                  <div className="text-xs uppercase tracking-widest text-warm-gray-500">Agregar tratamiento</div>
                  <div className="text-xs text-warm-gray-500">
                    Parejas o grupos: usa <span className="font-semibold text-dark">+</span> para repetir un tratamiento — se imprime como «2× …».
                  </div>
                </div>
                {servicesLoading ? (
                  <div className="input flex items-center gap-2 text-warm-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" /> Cargando tratamientos…
                  </div>
                ) : servicesError ? (
                  <div className="text-red-600 text-sm">{servicesError}</div>
                ) : (
                  <>
                    <input
                      type="search"
                      placeholder="Buscar por nombre…"
                      className="input mb-2"
                      value={treatmentsSearch}
                      onChange={e => setTreatmentsSearch(e.target.value)}
                    />
                    <div className="max-h-96 overflow-y-auto border border-beige-200 rounded-lg">
                      {/* Active site promotions: their treatments at the promo price. */}
                      {!treatmentsSearch.trim() && promos.length > 0 && !selectedPromo && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setPromosOpen(o => !o)}
                            aria-expanded={promosOpen}
                            className="w-full flex items-center justify-between px-3 py-2 bg-gold/10 text-xs uppercase tracking-widest text-gold-700 font-bold"
                          >
                            <span>Promociones activas ({promos.length})</span>
                            {promosOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                          {promosOpen && promos.map(promo => (
                            <button
                              key={promo.id}
                              type="button"
                              onClick={() => { setSelectedPromo(promo); setPromosOpen(false) }}
                              className="w-full flex items-center justify-between px-3 py-2 text-sm hover:bg-gold/5 border-t border-beige-200"
                            >
                              <span className="text-left flex-1 min-w-0">
                                <span className="block text-dark">{promo.title_es}</span>
                                {promo.services.length > 0 && (
                                  <span className="block text-xs text-warm-gray-500 truncate">{promo.services.join(' · ')}</span>
                                )}
                              </span>
                              <span className="text-warm-gray-500 mx-3 shrink-0">${promo.price.toFixed(2)}</span>
                              <Plus className="h-4 w-4 text-gold shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}
                      {visibleGroups.length === 0 ? (
                        <div className="px-3 py-4 text-sm text-warm-gray-500 text-center">
                          No hay resultados.
                        </div>
                      ) : (
                        visibleGroups.map(({ group, items }) => {
                          // Searching shows matches directly; otherwise each
                          // category opens on demand so the list starts short.
                          const searching = !!treatmentsSearch.trim()
                          const open = searching || !!openGroups[group]
                          return (
                          <div key={group}>
                            <button
                              type="button"
                              onClick={() => setOpenGroups(g => ({ ...g, [group]: !g[group] }))}
                              aria-expanded={open}
                              disabled={searching}
                              className="w-full flex items-center justify-between px-3 py-2 bg-beige-100 text-xs uppercase tracking-widest text-warm-gray-500 font-bold sticky top-0"
                            >
                              <span>{GROUP_LABEL[group]} ({items.length})</span>
                              {!searching && (open
                                ? <ChevronDown className="h-4 w-4" />
                                : <ChevronRight className="h-4 w-4" />)}
                            </button>
                            {open && items.map(s => (
                              <button
                                key={s.mindbody_service_id}
                                type="button"
                                onClick={() => addTreatment(s.mindbody_service_id)}
                                className="w-full flex items-center justify-between px-3 py-2 text-sm hover:bg-beige-50 border-t border-beige-200"
                              >
                                <span className="text-dark text-left flex-1">{s.service_name}</span>
                                <span className="text-warm-gray-500 mr-3">${s.price.toFixed(2)}</span>
                                <Plus className="h-4 w-4 text-gold" />
                              </button>
                            ))}
                          </div>
                          )
                        })
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Totals */}
              <div className="grid gap-4 md:grid-cols-3 pt-2 border-t border-beige-200">
                <div>
                  <div className="text-xs uppercase tracking-widest text-warm-gray-500">Subtotal</div>
                  <div className="text-dark font-medium mt-1">{formatMoney(treatmentSubtotalCents)}</div>
                </div>
                <div>
                  <label className="text-xs uppercase tracking-widest text-warm-gray-500">ITBMS (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="input mt-1"
                    value={itbmsPercent}
                    onChange={e => setItbmsPercent(e.target.value)}
                  />
                  <div className="text-xs text-warm-gray-500 mt-1">
                    = {formatMoney(treatmentItbmsCents)}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-widest text-warm-gray-500">Total</div>
                  <div className="text-2xl font-bold text-gold mt-1 tabular-nums">
                    {formatMoney(treatmentTotalCents)}
                  </div>
                </div>
              </div>

              <p className="text-xs text-warm-gray-500">
                Solo para referencia. La Gift Card se emite por el monto total —
                los tratamientos seleccionados se imprimen en la etiqueta si lo deseas.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Buyer */}
      <Card variant="default" padding="md">
        <CardHeader><CardTitle>2. Comprador</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {privilegeMode && (
            <p className="text-sm text-warm-gray-500">
              Quien compra la tarjeta. La tarjeta Privilege es <span className="font-medium text-dark">al portador</span>:
              no lleva destinatario ni dedicatoria, y sus beneficios son de quien la presente.
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="buyer-name">Nombre <span className="text-red-500">*</span></label>
              <ClientLookupInput
                id="buyer-name"
                value={buyerName}
                onChange={v => { setBuyerName(v); setBuyerClientId(null) }}
                onSelect={(c: ClientSuggestion) => {
                  setBuyerClientId(Number(c.id) || null)
                  if (c.email) setBuyerEmail(prev => prev || c.email!)
                  if (c.phone) setBuyerPhone(prev => prev || c.phone!)
                }}
                required
                placeholder="Buscar cliente o escribir un nombre"
              />
              {buyerClientId && (
                <p className="mt-1 text-xs text-warm-gray-500">Cliente Mindbody #{buyerClientId}</p>
              )}
            </div>
            <div>
              <label className="label">Email</label>
              <input type="email" className="input" value={buyerEmail} onChange={e => setBuyerEmail(e.target.value)} />
            </div>
            <div>
              <label className="label">Teléfono</label>
              <input type="tel" className="input" value={buyerPhone} onChange={e => setBuyerPhone(e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Recipient — gift cards only; a Privilege card belongs to its holder */}
      {!privilegeMode && (
      <Card variant="default" padding="md">
        <CardHeader><CardTitle>3. Destinatario</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="label" htmlFor="recipient-name">Nombre <span className="text-red-500">*</span></label>
              <ClientLookupInput
                id="recipient-name"
                value={recipientName}
                onChange={v => { setRecipientName(v); setRecipientClientId(null) }}
                onSelect={(c: ClientSuggestion) => {
                  setRecipientClientId(Number(c.id) || null)
                  if (c.email) setRecipientEmail(prev => prev || c.email!)
                }}
                required
                placeholder="Buscar cliente o escribir un nombre"
              />
              {recipientClientId && (
                <p className="mt-1 text-xs text-warm-gray-500">Cliente Mindbody #{recipientClientId}</p>
              )}
            </div>
            <div>
              <label className="label">Email (opcional)</label>
              <input type="email" className="input" value={recipientEmail} onChange={e => setRecipientEmail(e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>
      )}

      {/* Print details */}
      <Card variant="default" padding="md">
        <CardHeader><CardTitle>{privilegeMode ? '3' : '4'}. Detalles de impresión</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {!privilegeMode && (
            <div>
              <label className="label">Mensaje / Dedicatoria</label>
              <textarea rows={3} className="input" value={message} onChange={e => setMessage(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label">Nota interna</label>
            <textarea
              rows={2}
              className="input"
              value={staffNote}
              onChange={e => setStaffNote(e.target.value)}
              placeholder="Solo la ve el personal — nunca se imprime ni se envía al cliente."
            />
          </div>
          <div className="space-y-2">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" className="w-4 h-4 text-gold focus:ring-gold rounded"
                checked={printAmount} onChange={e => setPrintAmount(e.target.checked)} />
              <span className="text-dark">Imprimir el monto</span>
            </label>
            {!privilegeMode && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 text-gold focus:ring-gold rounded"
                  checked={printMessage} onChange={e => setPrintMessage(e.target.checked)} />
                <span className="text-dark">Imprimir el mensaje</span>
              </label>
            )}
            {amountMode === 'treatments' && (hasTreatments || selectedPromo) && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 text-gold focus:ring-gold rounded"
                  checked={printTreatments} onChange={e => setPrintTreatments(e.target.checked)} />
                <span className="text-dark">Imprimir los tratamientos incluidos</span>
              </label>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-4">
        <div className="text-sm text-warm-gray-500">
          {computedAmountCents > 0
            ? <>
                {isEdit ? 'Queda por' : 'Se emitirá por'} <span className="text-dark font-medium">{formatMoney(computedAmountCents)}</span>
                {amountMode === 'privilege' && privilegePriceCents > 0 && (
                  <> · precio de venta <span className="text-dark font-medium">{formatMoney(privilegePriceCents)}</span></>
                )}
              </>
            : '—'}
        </div>
        <div className="flex items-center gap-4">
          {error && <span className="text-red-600 text-sm">{error}</span>}
          <Button
            type="submit"
            isLoading={submitting}
            leftIcon={submitting
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : isEdit ? <Save className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </form>
  )
}
