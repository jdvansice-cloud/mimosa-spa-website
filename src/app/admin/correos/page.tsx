'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BarChart3, Gift, Loader2, Mail, PauseCircle, PlayCircle, RefreshCw, Send, ShieldCheck, Ticket } from 'lucide-react'
import { Card } from '@/components/ui'
import { AdminPage } from '@/components/admin/AdminPage'
import { StatusPill } from '@/components/admin/AdminTable'
import { cn } from '@/lib/utils'
import type { MailerSettings } from '@/lib/mailer/settings'
import type { CampaignResult, ConsentCounts, FlowResult, QueueCount } from '@/lib/mailer/stats'
import type { ConsentSource, MailerFlow, OfferSettings } from '@/lib/mailer/types'

// The owner's offer emails: each flow on or off with its gift, a test to
// yourself, pause and resume, one address's consent, the Arrocha code, and the
// results against the comparison group. Everything comes from
// /api/admin/mailer.

interface PageData {
  migrated: true
  settings: MailerSettings
  treatments: Array<{ id: number; name: string }>
  configured: { mailerSecret: boolean; resend: boolean }
  // The numbers: a section that could not be read is null (never zeros), and statsError is true.
  today: { date: string; counts: Record<MailerFlow, QueueCount> } | null
  results: { days7: FlowResult[]; days30: FlowResult[] } | null
  consent: ConsentCounts | null
  arrocha: { campaigns: CampaignResult[]; mailchimpSignups: { days7: number; days30: number } } | null
  statsError: boolean
}
interface Promotion {
  id: string
  title_es: string
  hidden?: boolean
}
type Tab = 'flujos' | 'consentimiento' | 'arrocha' | 'resultados'
type Status = { ok: boolean; text: string } | null

const FLOWS: MailerFlow[] = ['birthday', 'second_visit', 'winback']
const FLOW_LABEL: Record<MailerFlow, string> = {
  birthday: 'Cumpleaños',
  second_visit: 'Segunda visita',
  winback: 'Te extrañamos',
}
const FLOW_WHEN: Record<MailerFlow, string> = {
  birthday: 'El día de su cumpleaños, a clientes con fecha de nacimiento real.',
  second_visit: 'A los 21 días de su primera visita completada, y un recordatorio el día 28. Se detiene si reserva.',
  winback: 'A los 60, 120 y 180 días de su última visita completada, sin cita por delante.',
}
const SOURCE_LABEL: Partial<Record<ConsentSource, string>> = {
  signin: 'Al iniciar sesión o pagar',
  portal: 'Portal del cliente',
  desk_qr: 'QR en recepción',
  mailchimp: 'Mailchimp (formulario)',
  mindbody_no: 'Mindbody (casilla desmarcada)',
  unsubscribe: 'Se dio de baja',
  bounce: 'Correo rebotado',
  complaint: 'Lo marcó como spam',
  admin: 'Desde este panel',
}
// Monday first; the value is getDay()'s (0 = Sunday).
const WEEKDAY_BOXES = [
  { day: 1, label: 'lun' },
  { day: 2, label: 'mar' },
  { day: 3, label: 'mié' },
  { day: 4, label: 'jue' },
  { day: 5, label: 'vie' },
  { day: 6, label: 'sáb' },
  { day: 0, label: 'dom' },
]
const SEED_FLOW = { enabled: false, offer: { offerName: '', shortText: '', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: null } }

const inputCls =
  'w-full rounded-lg border border-beige px-3 py-2 text-sm focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold disabled:bg-beige/30 disabled:text-warm-gray-500'
const buttonCls =
  'inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-beige-400 px-4 text-sm hover:bg-beige/50 disabled:opacity-50 disabled:cursor-not-allowed'
const primaryCls =
  'inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg bg-dark px-4 text-sm font-semibold text-cream disabled:opacity-50 disabled:cursor-not-allowed'

/** "2026-12-26" → "26 dic 2026", read as a calendar date (no time zone shift). */
function day(date: string | null): string {
  if (!date) return '—'
  return new Date(`${date.slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-PA', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  })
}
/** A stored time, on Panama's clock. */
function moment(iso: string): string {
  return new Date(iso).toLocaleString('es-PA', {
    timeZone: 'America/Panama', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}
const rate = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)} %` : '—')
const daysLabel = (weekdays: number[]) =>
  weekdays.length === 7 ? 'todos los días' : WEEKDAY_BOXES.filter((b) => weekdays.includes(b.day)).map((b) => b.label).join(', ')

async function call(method: 'POST' | 'PUT', body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch('/api/admin/mailer', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : 'No se pudo completar')
  return json
}

/** Where a section of the numbers could not be read: said plainly, never shown as zeros. */
function NumbersMissing() {
  return <p className="text-sm text-red-700">No se pudieron cargar los números. Pulsa Actualizar para intentarlo de nuevo.</p>
}

function StatusLine({ status }: { status: Status }) {
  if (!status) return null
  return <span className={cn('text-sm', status.ok ? 'text-green-700' : 'text-red-700')}>{status.text}</span>
}

function WeekdayBoxes({ value, onChange, disabled }: { value: number[]; onChange: (v: number[]) => void; disabled: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {WEEKDAY_BOXES.map((b) => {
        const on = value.includes(b.day)
        return (
          <label
            key={b.day}
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border px-2 text-sm',
              on ? 'border-gold bg-gold/15 text-dark' : 'border-beige text-warm-gray-500',
              disabled && 'cursor-not-allowed opacity-60'
            )}
          >
            <input
              type="checkbox"
              className="sr-only"
              checked={on}
              disabled={disabled}
              onChange={() => onChange(on ? value.filter((d) => d !== b.day) : [...value, b.day])}
            />
            {b.label}
          </label>
        )
      })}
    </div>
  )
}

function TabButton({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; label: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'flex min-h-[44px] items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition-colors',
        active ? 'border-gold text-dark' : 'border-transparent text-warm-gray-500 hover:text-dark'
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  )
}

// ---------- Flujos ----------

function FlowCard({
  flow, settings, today, week, numbersMissing, treatments, catchupUntil, disabled, onSaved,
}: {
  flow: MailerFlow
  settings: { enabled: boolean; offer: OfferSettings }
  today: QueueCount | null
  /** Today's queue or the week's results could not be read. */
  numbersMissing: boolean
  week: FlowResult | null
  treatments: Array<{ id: number; name: string }>
  catchupUntil: string | null
  disabled: boolean
  onSaved: () => void
}) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [offer, setOffer] = useState<OfferSettings>(settings.offer)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  // New stored settings (after a save or a refresh) replace the form; the
  // same settings again leave unsaved edits alone.
  const stored = JSON.stringify(settings)
  const [shown, setShown] = useState(stored)
  if (shown !== stored) {
    setShown(stored)
    setEnabled(settings.enabled)
    setOffer(settings.offer)
  }

  const dirty = enabled !== settings.enabled || JSON.stringify(offer) !== JSON.stringify(settings.offer)
  const edit = (patch: Partial<OfferSettings>) => { setOffer({ ...offer, ...patch }); setStatus(null) }

  async function save() {
    if (enabled && !settings.enabled &&
      !confirm(`¿Encender "${FLOW_LABEL[flow]}"? Desde el próximo envío, los clientes que aceptaron recibir ofertas empezarán a recibir este correo.`)) return
    setSaving(true)
    setStatus(null)
    try {
      await call('PUT', { flow, enabled, offer: { ...offer, validDays: Number(offer.validDays) } })
      setStatus({ ok: true, text: 'Guardado' })
      onSaved()
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar' })
    } finally {
      setSaving(false)
    }
  }

  async function sendTest() {
    setTesting(true)
    setStatus(null)
    try {
      await call('POST', { action: 'test', flow })
      setStatus({ ok: true, text: 'Prueba enviada a tu correo' })
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo enviar la prueba' })
    } finally {
      setTesting(false)
    }
  }

  const knownTreatment = offer.serviceId === null || treatments.some((t) => t.id === offer.serviceId)

  return (
    <Card padding="none" className="p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-xl font-semibold text-dark">{FLOW_LABEL[flow]}</h2>
            <StatusPill tone={settings.enabled ? 'green' : 'gray'}>{settings.enabled ? 'Encendido' : 'Apagado'}</StatusPill>
          </div>
          <p className="mt-1 text-sm text-warm-gray-500">{FLOW_WHEN[flow]}</p>
          {flow === 'winback' && (
            <p className="mt-1 text-xs text-warm-gray-500">
              {catchupUntil
                ? `Puesta al día: hasta el ${day(catchupUntil)} también llega a clientes que ya pasaron una marca (hasta 540 días).`
                : 'La primera vez que lo enciendas, durante 14 días también llegará a clientes que ya pasaron una marca (hasta 540 días).'}
            </p>
          )}
        </div>
        <label className={cn('inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm', disabled && 'cursor-not-allowed opacity-60')}>
          <input type="checkbox" className="h-5 w-5 accent-gold" checked={enabled} disabled={disabled}
            onChange={(e) => { setEnabled(e.target.checked); setStatus(null) }} />
          Encendido
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs text-warm-gray-500" htmlFor={`${flow}-name`}>Nombre del regalo</label>
          <input id={`${flow}-name`} className={inputCls} maxLength={80} value={offer.offerName} disabled={disabled}
            onChange={(e) => edit({ offerName: e.target.value })} placeholder="Facial express de regalo" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-warm-gray-500" htmlFor={`${flow}-days`}>Días de validez (1 a 90)</label>
          <input id={`${flow}-days`} className={inputCls} type="number" min={1} max={90} step={1} value={offer.validDays} disabled={disabled}
            onChange={(e) => edit({ validDays: e.target.value === '' ? 0 : Number(e.target.value) })} />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs text-warm-gray-500" htmlFor={`${flow}-text`}>Texto corto (opcional)</label>
          <textarea id={`${flow}-text`} className={inputCls} rows={2} maxLength={200} value={offer.shortText} disabled={disabled}
            onChange={(e) => edit({ shortText: e.target.value })} placeholder="Un facial de 30 minutos en tu próxima visita." />
        </div>
        <div>
          <span className="mb-1 block text-xs text-warm-gray-500">Días en que aplica</span>
          <WeekdayBoxes value={offer.weekdays} disabled={disabled} onChange={(weekdays) => edit({ weekdays })} />
        </div>
        <div>
          <label className="mb-1 block text-xs text-warm-gray-500" htmlFor={`${flow}-service`}>El botón abre</label>
          {treatments.length > 0 && knownTreatment ? (
            <select id={`${flow}-service`} className={inputCls} disabled={disabled} value={offer.serviceId ?? ''}
              onChange={(e) => edit({ serviceId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">La reserva, sin tratamiento elegido</option>
              {treatments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          ) : (
            <input id={`${flow}-service`} className={inputCls} type="number" min={1} step={1} disabled={disabled}
              value={offer.serviceId ?? ''} placeholder="Id del tratamiento en Mindbody (opcional)"
              onChange={(e) => edit({ serviceId: e.target.value === '' ? null : Number(e.target.value) })} />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryCls} onClick={save} disabled={disabled || saving || !dirty}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} Guardar
        </button>
        <button type="button" className={buttonCls} onClick={sendTest} disabled={disabled || testing || dirty}
          title={dirty ? 'Guarda los cambios antes de enviarte una prueba' : undefined}>
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviarme una prueba
        </button>
        {dirty && !status && <span className="text-sm text-amber-700">Cambios sin guardar</span>}
        <StatusLine status={status} />
      </div>
      <p className="text-xs text-warm-gray-500">
        La prueba llega a tu propio correo con el código PRUEBA. Su enlace &quot;Darme de baja&quot; es real: si lo usas, tu correo deja de recibir ofertas.
      </p>

      {numbersMissing && <div className="border-t border-beige pt-3"><NumbersMissing /></div>}
      {(today || week) && (
        <div className="grid gap-2 border-t border-beige pt-3 text-sm sm:grid-cols-2">
          {today && (
            <p className="text-warm-gray-600">
              <span className="font-medium text-dark">Hoy:</span> {today.queued} en cola · {today.sent} enviados
              {today.maybeSent > 0 && ` · ${today.maybeSent} posiblemente enviados`} · {today.failed} fallidos · {today.skipped} omitidos · {today.holdout} en el grupo de comparación
            </p>
          )}
          {week && (
            <p className="text-warm-gray-600">
              <span className="font-medium text-dark">Últimos 7 días:</span> {week.sent} enviados · {week.opened} abiertos · {week.clicked} clics · {week.booked} reservaron con el código · {week.visited30} visitaron
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

// ---------- Consentimiento ----------

function ConsentTab({ consent, missing, disabled }: { consent: ConsentCounts | null; missing: boolean; disabled: boolean }) {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<{ found: boolean; status?: string; source?: ConsentSource; at?: string } | null>(null)
  const [status, setStatus] = useState<Status>(null)

  async function lookup() {
    setBusy(true)
    setStatus(null)
    setFound(null)
    try {
      setFound((await call('POST', { action: 'lookup', email: address })) as typeof found)
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo buscar' })
    } finally {
      setBusy(false)
    }
  }

  async function setNo() {
    if (!confirm('¿Marcar este correo como "No"? Dejará de recibir ofertas por correo; esta noche se pasa también a Mailchimp y a Mindbody.')) return
    setBusy(true)
    setStatus(null)
    try {
      await call('POST', { action: 'set_no', email: address })
      setStatus({ ok: true, text: 'Listo: ese correo ya no recibirá ofertas.' })
      setFound(null)
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo guardar' })
    } finally {
      setBusy(false)
    }
  }

  const sources = consent ? (Object.entries(consent.yes) as Array<[keyof ConsentCounts['yes'], { total: number; days7: number }]>) : []

  return (
    <div className="space-y-4">
      <Card padding="none" className="p-4 sm:p-6">
        <h2 className="font-display text-xl font-semibold text-dark">Quién dijo que sí</h2>
        <p className="mt-1 text-sm text-warm-gray-500">
          Respuestas registradas por origen. Una misma persona puede tener varias; manda la más reciente.
        </p>
        {missing && <div className="mt-3"><NumbersMissing /></div>}
        <table className={cn('mt-3 w-full text-sm', !consent && 'hidden')}>
          <thead>
            <tr className="border-b border-beige text-left text-xs text-warm-gray-500">
              <th className="py-2 font-medium">Origen</th>
              <th className="py-2 text-right font-medium">Sí, en total</th>
              <th className="py-2 text-right font-medium">Últimos 7 días</th>
            </tr>
          </thead>
          <tbody>
            {sources.map(([s, n]) => (
              <tr key={s} className="border-b border-beige/60">
                <td className="py-2 text-dark">{SOURCE_LABEL[s]}</td>
                <td className="py-2 text-right tabular-nums">{n.total}</td>
                <td className="py-2 text-right tabular-nums">{n.days7}</td>
              </tr>
            ))}
            {consent && (
              <tr>
                <td className="py-2 text-dark">Respuestas &quot;No&quot; (todas)</td>
                <td className="py-2 text-right tabular-nums">{consent.no}</td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card padding="none" className="p-4 sm:p-6 space-y-3">
        <h2 className="font-display text-xl font-semibold text-dark">Buscar un correo</h2>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={inputCls} type="email" value={address} disabled={disabled} placeholder="cliente@correo.com"
            onChange={(e) => { setAddress(e.target.value); setFound(null); setStatus(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter' && address.trim()) lookup() }} />
          <button type="button" className={buttonCls} onClick={lookup} disabled={disabled || busy || !address.trim()}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Buscar
          </button>
          <button type="button" className={cn(buttonCls, 'text-red-700')} onClick={setNo} disabled={disabled || busy || !address.trim()}>
            Marcar como &quot;No&quot;
          </button>
        </div>
        {found && (
          found.found ? (
            <p className="text-sm text-dark">
              <StatusPill tone={found.status === 'yes' ? 'green' : 'red'}>{found.status === 'yes' ? 'Sí' : 'No'}</StatusPill>{' '}
              {found.source ? SOURCE_LABEL[found.source] ?? found.source : ''} · {found.at ? moment(found.at) : ''}
            </p>
          ) : (
            <p className="text-sm text-warm-gray-500">Ese correo no tiene ninguna respuesta: no recibe ofertas.</p>
          )
        )}
        <StatusLine status={status} />
      </Card>
    </div>
  )
}

// ---------- Arrocha ----------

function ArrochaTab({
  arrocha, missing, promotions, disabled, onSaved,
}: {
  arrocha: PageData['arrocha'] | null
  /** The codes' numbers and the sign-ups could not be read. */
  missing: boolean
  promotions: Promotion[]
  disabled: boolean
  onSaved: () => void
}) {
  const empty = { code: '', offerName: '', weekdays: [1, 2, 3, 4], validUntil: '', promotionId: '' }
  const [form, setForm] = useState(empty)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const promotionName = (id: string | null) => (id ? promotions.find((p) => p.id === id)?.title_es ?? 'Promoción' : '—')

  async function create() {
    setSaving(true)
    setStatus(null)
    try {
      await call('POST', {
        action: 'campaign_code',
        code: form.code,
        offerName: form.offerName,
        weekdays: form.weekdays,
        validUntil: form.validUntil,
        promotionId: form.promotionId || null,
      })
      setStatus({ ok: true, text: 'Código creado' })
      setForm(empty)
      onSaved()
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo crear' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Card padding="none" className="p-4">
          <p className="text-xs text-warm-gray-500">Inscritos en Mailchimp, últimos 7 días</p>
          <p className="mt-1 text-2xl font-display font-semibold text-dark tabular-nums">{arrocha?.mailchimpSignups.days7 ?? '—'}</p>
        </Card>
        <Card padding="none" className="p-4">
          <p className="text-xs text-warm-gray-500">Inscritos en Mailchimp, últimos 30 días</p>
          <p className="mt-1 text-2xl font-display font-semibold text-dark tabular-nums">{arrocha?.mailchimpSignups.days30 ?? '—'}</p>
        </Card>
      </div>

      <Card padding="none" className="p-4 sm:p-6">
        <h2 className="font-display text-xl font-semibold text-dark">Códigos de campaña</h2>
        <p className="mt-1 text-sm text-warm-gray-500">
          Un código compartido, solo para la primera visita y una vez por cliente. &quot;Vinieron&quot;: clientes con una cita completada hasta 30 días después de usarlo.
        </p>
        {missing ? (
          <div className="mt-3"><NumbersMissing /></div>
        ) : arrocha && arrocha.campaigns.length > 0 ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-beige text-left text-xs text-warm-gray-500">
                  <th className="py-2 font-medium">Código</th>
                  <th className="py-2 font-medium">Oferta</th>
                  <th className="py-2 font-medium">Días</th>
                  <th className="py-2 font-medium">Válido hasta</th>
                  <th className="py-2 font-medium">Promoción</th>
                  <th className="py-2 text-right font-medium">Reservas</th>
                  <th className="py-2 text-right font-medium">Vinieron</th>
                </tr>
              </thead>
              <tbody>
                {arrocha.campaigns.map((c) => (
                  <tr key={c.code} className="border-b border-beige/60">
                    <td className="py-2 font-mono font-semibold text-dark">
                      {c.code} {!c.active && <StatusPill tone="gray">inactivo</StatusPill>}
                    </td>
                    <td className="py-2">{c.offerName}</td>
                    <td className="py-2 text-xs">{daysLabel(c.weekdays)}</td>
                    <td className="py-2 text-xs">{day(c.validUntil)}</td>
                    <td className="py-2 text-xs">{promotionName(c.promotionId)}</td>
                    <td className="py-2 text-right tabular-nums">{c.uses}</td>
                    <td className="py-2 text-right tabular-nums">{c.visited30}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-warm-gray-500">Todavía no hay códigos de campaña.</p>
        )}
      </Card>

      <Card padding="none" className="p-4 sm:p-6 space-y-3">
        <h2 className="font-display text-xl font-semibold text-dark">Nuevo código de campaña</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-warm-gray-500" htmlFor="campaign-code">Código (4 a 20 letras, números o guiones)</label>
            <input id="campaign-code" className={`${inputCls} uppercase font-mono`} maxLength={20} value={form.code} disabled={disabled}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="ARROCHA" />
          </div>
          <div>
            <label className="mb-1 block text-xs text-warm-gray-500" htmlFor="campaign-name">Nombre de la oferta</label>
            <input id="campaign-name" className={inputCls} maxLength={80} value={form.offerName} disabled={disabled}
              onChange={(e) => setForm({ ...form, offerName: e.target.value })} placeholder="Masaje relajante de bienvenida" />
          </div>
          <div>
            <span className="mb-1 block text-xs text-warm-gray-500">Días en que aplica</span>
            <WeekdayBoxes value={form.weekdays} disabled={disabled} onChange={(weekdays) => setForm({ ...form, weekdays })} />
          </div>
          <div>
            <label className="mb-1 block text-xs text-warm-gray-500" htmlFor="campaign-until">Válido hasta</label>
            <input id="campaign-until" className={inputCls} type="date" value={form.validUntil} disabled={disabled}
              onChange={(e) => setForm({ ...form, validUntil: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs text-warm-gray-500" htmlFor="campaign-promo">Promoción que abre el enlace (opcional)</label>
            <select id="campaign-promo" className={inputCls} value={form.promotionId} disabled={disabled}
              onChange={(e) => setForm({ ...form, promotionId: e.target.value })}>
              <option value="">Ninguna</option>
              {promotions.map((p) => (
                <option key={p.id} value={p.id}>{p.title_es}{p.hidden ? ' (solo con enlace)' : ''}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryCls} onClick={create}
            disabled={disabled || saving || !form.code.trim() || !form.offerName.trim() || !form.validUntil}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Crear código
          </button>
          <StatusLine status={status} />
        </div>
      </Card>
    </div>
  )
}

// ---------- Resultados ----------

function ResultsTab({ results, missing }: { results: PageData['results'] | null; missing: boolean }) {
  const [window_, setWindow] = useState<'days7' | 'days30'>('days7')
  const rows = results?.[window_] ?? []
  return (
    <Card padding="none" className="p-4 sm:p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold text-dark">Resultados por flujo</h2>
        <div className="flex gap-1.5">
          {(['days7', 'days30'] as const).map((w) => (
            <button key={w} type="button" onClick={() => setWindow(w)}
              className={cn(buttonCls, window_ === w && 'border-gold bg-gold/15 text-dark')}>
              {w === 'days7' ? 'Últimos 7 días' : 'Últimos 30 días'}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-warm-gray-500">
        Correos escritos en ese período. &quot;Visitaron&quot;: una cita completada entre el día siguiente y 30 días después; los correos recientes todavía pueden sumar visitas.
        El grupo de comparación (1 de cada 10) no recibe el correo: si los que lo recibieron vuelven más, el correo funciona.
        Los &quot;posiblemente enviados&quot; no se cuentan.
      </p>
      {missing && <NumbersMissing />}
      <div className={cn('overflow-x-auto', !results && 'hidden')}>
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-beige text-left text-xs text-warm-gray-500">
              <th className="py-2 font-medium">Flujo</th>
              <th className="py-2 text-right font-medium">Enviados</th>
              <th className="py-2 text-right font-medium">Entregados</th>
              <th className="py-2 text-right font-medium">Abiertos</th>
              <th className="py-2 text-right font-medium">Clics</th>
              <th className="py-2 text-right font-medium">Reservaron con el código</th>
              <th className="py-2 text-right font-medium">Visitaron</th>
              <th className="py-2 text-right font-medium">Comparación</th>
              <th className="py-2 text-right font-medium">Visitaron</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.flow} className="border-b border-beige/60">
                <td className="py-2 text-dark">{FLOW_LABEL[r.flow]}</td>
                <td className="py-2 text-right tabular-nums">{r.sent}</td>
                <td className="py-2 text-right tabular-nums">{r.delivered}</td>
                <td className="py-2 text-right tabular-nums">{r.opened}</td>
                <td className="py-2 text-right tabular-nums">{r.clicked}</td>
                <td className="py-2 text-right tabular-nums">{r.booked}</td>
                <td className="py-2 text-right tabular-nums">{r.visited30} <span className="text-warm-gray-500">({rate(r.visited30, r.sent)})</span></td>
                <td className="py-2 text-right tabular-nums">{r.holdout}</td>
                <td className="py-2 text-right tabular-nums">{r.holdoutVisited30} <span className="text-warm-gray-500">({rate(r.holdoutVisited30, r.holdout)})</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// ---------- the page ----------

export default function AdminMailerPage() {
  const [data, setData] = useState<PageData | null>(null)
  const [migrated, setMigrated] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [tab, setTab] = useState<Tab>('flujos')
  const [pausing, setPausing] = useState(false)
  const [pauseStatus, setPauseStatus] = useState<Status>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/admin/mailer')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo cargar')
      if (json.migrated === false) {
        setMigrated(false)
        setData(null)
        return
      }
      setMigrated(true)
      setData(json as PageData)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Error de conexión')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // The promotions the Arrocha link may open (link-only ones included: the full list is the admin's).
  useEffect(() => {
    ;(async () => {
      try {
        const res = await fetch('/api/promotions?active=false')
        const json = await res.json()
        if (res.ok && Array.isArray(json.data)) setPromotions(json.data as Promotion[])
      } catch {
        // Without the list, a code is created with no promotion.
      }
    })()
  }, [])

  const disabled = !migrated || !data
  const global = data?.settings.global

  async function togglePause() {
    if (!global) return
    const pause = !global.paused
    if (pause && !confirm('¿Pausar todos los correos de ofertas? No se enviará ninguno hasta que los reanudes.')) return
    setPausing(true)
    setPauseStatus(null)
    try {
      await call('POST', { action: pause ? 'pause' : 'resume' })
      await load()
    } catch (e) {
      setPauseStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo completar' })
    } finally {
      setPausing(false)
    }
  }

  const week = (flow: MailerFlow) => data?.results?.days7.find((r) => r.flow === flow) ?? null

  return (
    <AdminPage
      title="Correos"
      icon={Mail}
      description="Ofertas por correo para los clientes que aceptaron recibirlas: cumpleaños, segunda visita y te extrañamos, más el código de Arrocha."
      actions={
        <button type="button" onClick={load} className={buttonCls} disabled={loading}>
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> Actualizar
        </button>
      }
    >
      <div className="space-y-4">
        {loading && !data && migrated && (
          <div className="flex items-center gap-2 py-12 text-warm-gray-500 justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-gold" /> Cargando...
          </div>
        )}
        {loadError && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</p>}

        {!migrated && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">Falta correr la migración de correos</p>
              <p>Hasta que se corra <span className="font-mono">20261212_mailer.sql</span> en Supabase, nada de esta página se puede cambiar y no se envía ningún correo de ofertas.</p>
            </div>
          </div>
        )}

        {data && (!data.configured.mailerSecret || !data.configured.resend) && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              {!data.configured.mailerSecret && 'Falta configurar MAILER_SECRET. '}
              {!data.configured.resend && 'Falta la clave de Resend. '}
              Mientras falte, no se envía ningún correo de ofertas, aunque un flujo esté encendido.
            </p>
          </div>
        )}

        {data?.statsError && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>No se pudieron cargar algunos números. Los controles funcionan: puedes pausar el envío o apagar un flujo. Pulsa Actualizar para intentarlo de nuevo.</p>
          </div>
        )}

        {global && (
          global.paused ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
              <div className="flex items-start gap-3 text-sm text-red-800">
                <PauseCircle className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p className="font-semibold">Los correos de ofertas están en pausa</p>
                  {global.pausedReason && <p>Motivo: {global.pausedReason}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusLine status={pauseStatus} />
                <button type="button" className={primaryCls} onClick={togglePause} disabled={disabled || pausing}>
                  {pausing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />} Reanudar
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-beige bg-white px-4 py-3">
              <p className="flex items-center gap-2 text-sm text-dark">
                <ShieldCheck className="h-5 w-5 text-green-700" />
                Envío activo. Se pausa solo si hay demasiadas quejas o rebotes.
              </p>
              <div className="flex items-center gap-2">
                <StatusLine status={pauseStatus} />
                <button type="button" className={buttonCls} onClick={togglePause} disabled={disabled || pausing}>
                  {pausing ? <Loader2 className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />} Pausar todo
                </button>
              </div>
            </div>
          )
        )}

        {(data || !migrated) && (
          <>
            <div role="tablist" className="flex gap-2 overflow-x-auto border-b border-beige">
              <TabButton active={tab === 'flujos'} onClick={() => setTab('flujos')} icon={Gift} label="Flujos" />
              <TabButton active={tab === 'consentimiento'} onClick={() => setTab('consentimiento')} icon={ShieldCheck} label="Consentimiento" />
              <TabButton active={tab === 'arrocha'} onClick={() => setTab('arrocha')} icon={Ticket} label="Arrocha" />
              <TabButton active={tab === 'resultados'} onClick={() => setTab('resultados')} icon={BarChart3} label="Resultados" />
            </div>

            {tab === 'flujos' && (
              <div className="space-y-4">
                {FLOWS.map((flow) => (
                  <FlowCard
                    key={flow}
                    flow={flow}
                    settings={data?.settings.flows[flow] ?? SEED_FLOW}
                    today={data?.today?.counts[flow] ?? null}
                    week={week(flow)}
                    numbersMissing={!!data && (data.today === null || data.results === null)}
                    treatments={data?.treatments ?? []}
                    catchupUntil={global?.winbackCatchupUntil ?? null}
                    disabled={disabled}
                    onSaved={load}
                  />
                ))}
              </div>
            )}
            {tab === 'consentimiento' && <ConsentTab consent={data?.consent ?? null} missing={!!data && data.consent === null} disabled={disabled} />}
            {tab === 'arrocha' && <ArrochaTab arrocha={data?.arrocha ?? null} missing={!!data && data.arrocha === null} promotions={promotions} disabled={disabled} onSaved={load} />}
            {tab === 'resultados' && <ResultsTab results={data?.results ?? null} missing={!!data && data.results === null} />}
          </>
        )}
      </div>
    </AdminPage>
  )
}
