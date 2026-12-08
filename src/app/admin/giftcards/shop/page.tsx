'use client'

import { useState, useEffect, useCallback } from 'react'
import { Save, Loader2, Eye, EyeOff, Plus } from 'lucide-react'
import { Button, Card, CardHeader, CardTitle, CardContent, Spinner } from '@/components/ui'
import { treatmentsCardChoices } from '@/lib/giftshop/mindbodyProducts'
import { AdminTable, CardField, type AdminColumn } from '@/components/admin/AdminTable'

interface ShopSettings {
  shop_enabled: boolean
  occasion_slug: string | null
  default_mindbody_location_id: number
  serial_config_id: string | null
  whatsapp_delivery_enabled: boolean
  notify_email: string | null
  /** Present only once the treatment gift cards migration has run. */
  treatments_mindbody_giftcard_id?: number | null
  /** Present only once the pick-up migration has run. */
  pickup_enabled?: boolean
}

interface CatalogItem {
  id: string
  kind: string
  name_es: string
  amount_cents: number
  sale_amount_cents?: number | null
  mindbody_giftcard_id: number | null
  mindbody_layout_id: number | null
  sort_order: number
  is_active: boolean
  /** Page that offers the item: the gift card shop or the Privilege page. */
  sold_on?: 'giftcards' | 'privilege' | null
  /** Months a card bought online is valid; empty = one year. */
  validity_months?: number | null
}

/** A gift card configured in Mindbody (name, value and price come from there). */
interface MbProduct {
  id: number
  name: string
  valueCents: number
  priceCents: number
}

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`
const mbLabel = (p: MbProduct) =>
  p.priceCents < p.valueCents
    ? `${p.name} · vale ${usd(p.valueCents)}, se vende a ${usd(p.priceCents)}`
    : `${p.name} · ${usd(p.valueCents)}`
/** Sellable online: a fixed value and a real price (not a courtesy or donation card). */
const mbSellable = (p: MbProduct) => p.valueCents > 0 && p.priceCents > 0 && p.priceCents <= p.valueCents

interface SerialConfig {
  id: string
  location_name: string
  prefix: string
  mindbody_location_id: number
  is_active: boolean
}

export default function AdminGcShopPage() {
  const [settings, setSettings] = useState<ShopSettings | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [serialConfigs, setSerialConfigs] = useState<SerialConfig[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  // null = Mindbody could not be reached: fall back to typing the ID.
  const [mbProducts, setMbProducts] = useState<MbProduct[] | null>(null)
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({})
  const [addId, setAddId] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const cfgRes = await fetch('/api/admin/giftcards/config')
      const cfgJson = await cfgRes.json().catch(() => ({}))
      setSerialConfigs(cfgJson.data ?? [])
      const res = await fetch('/api/admin/giftcards/shop')
      if (res.ok) {
        const data = await res.json()
        setSettings(data.settings)
        setCatalog(data.catalog || [])
        setMbProducts(Array.isArray(data.mindbodyProducts) ? data.mindbodyProducts : null)
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  const [saleErrors, setSaleErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    load()
  }, [load])

  const saveSettings = async () => {
    if (!settings) return
    setIsSaving(true)
    setStatus(null)
    try {
      const res = await fetch('/api/admin/giftcards/shop', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      })
      if (res.ok) {
        setStatus('Guardado')
      } else {
        const body = await res.json().catch(() => null)
        setStatus(typeof body?.error === 'string' ? body.error : 'Error al guardar')
      }
    } finally {
      setIsSaving(false)
    }
  }

  const patchItem = async (id: string, patch: Partial<CatalogItem> & { name_en?: string }) => {
    const res = await fetch('/api/admin/giftcards/shop', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item: { id, ...patch } }),
    })
    const json = await res.json().catch(() => ({}))
    setItemErrors(prev => {
      const { [id]: _drop, ...rest } = prev
      return res.ok ? rest : { ...rest, [id]: json.error || 'No se pudo guardar' }
    })
    await load()
  }

  // Add a Mindbody gift card to the shop: it arrives hidden, with Mindbody's name, value and price.
  const addFromMindbody = async () => {
    if (!addId) return
    setAdding(true)
    setAddError(null)
    try {
      const res = await fetch('/api/admin/giftcards/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mindbodyGiftCardId: Number(addId) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setAddError(json.error || 'No se pudo agregar')
      else setAddId('')
      await load()
    } finally {
      setAdding(false)
    }
  }

  if (isLoading || !settings) return <Spinner className="py-12" />

  const inputCls = 'w-full border border-beige rounded-lg p-2 text-sm'

  const linkedIds = new Set(catalog.map(c => c.mindbody_giftcard_id).filter((x): x is number => x != null).map(Number))
  const mbOf = (i: CatalogItem) =>
    i.mindbody_giftcard_id != null ? mbProducts?.find(p => p.id === Number(i.mindbody_giftcard_id)) : undefined
  /** A monetary item tied to a Mindbody gift card: its value and price come from Mindbody. */
  const isLinked = (i: CatalogItem) => i.kind === 'monetary' && i.mindbody_giftcard_id != null

  const mbIdInput = (i: CatalogItem) => {
    // Experiences, or Mindbody unreachable: type the ID as before.
    if (i.kind !== 'monetary' || !mbProducts) {
      return (
        <input
          key={`mb-${i.id}-${i.mindbody_giftcard_id ?? ''}`}
          type="number"
          className="w-28 border border-beige-400 rounded p-1.5 text-sm"
          aria-label={`Mindbody Gift Card ID de ${i.name_es}`}
          defaultValue={i.mindbody_giftcard_id ?? ''}
          onBlur={e => {
            const next = e.target.value === '' ? null : Number(e.target.value)
            if (next === (i.mindbody_giftcard_id ?? null)) return
            patchItem(i.id, { mindbody_giftcard_id: next })
          }}
        />
      )
    }
    const current = i.mindbody_giftcard_id != null ? Number(i.mindbody_giftcard_id) : null
    const options = mbProducts.filter(p => p.id === current || (mbSellable(p) && !linkedIds.has(p.id)))
    const known = current == null || mbProducts.some(p => p.id === current)
    return (
      <div className="w-44">
        <select
          className="w-full border border-beige-400 rounded p-1.5 text-sm"
          title={mbOf(i) ? mbLabel(mbOf(i)!) : undefined}
          aria-label={`Gift card de Mindbody para ${i.name_es}`}
          value={current ?? ''}
          onChange={e => patchItem(i.id, { mindbody_giftcard_id: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">Sin gift card de Mindbody</option>
          {!known && <option value={current!}>ID {current} (no existe en Mindbody)</option>}
          {options.map(p => (
            <option key={p.id} value={p.id}>{mbLabel(p)}</option>
          ))}
        </select>
        {current != null && (
          <button
            type="button"
            className="mt-1 text-xs text-gold-700 hover:underline"
            onClick={() => patchItem(i.id, { mindbody_giftcard_id: current })}
          >
            Actualizar desde Mindbody
          </button>
        )}
        {!known && <p className="text-xs text-red-600 mt-1" role="alert">Ese ID ya no existe en Mindbody.</p>}
      </div>
    )
  }

  const nameInput = (i: CatalogItem) => (
    <div>
      <input
        key={`name-${i.id}-${i.name_es}`}
        type="text"
        className="w-full min-w-[9rem] border border-beige-400 rounded p-1.5 text-sm font-medium"
        aria-label={`Nombre en la tienda de ${i.name_es}`}
        defaultValue={i.name_es}
        maxLength={80}
        onBlur={e => {
          const next = e.target.value.trim()
          if (!next || next === i.name_es) return
          patchItem(i.id, { name_es: next, name_en: next })
        }}
      />
      {itemErrors[i.id] && <p className="text-xs text-red-600 mt-1" role="alert">{itemErrors[i.id]}</p>}
    </div>
  )

  // Months a card bought online is valid; empty = one year.
  const validityInput = (i: CatalogItem) => (
    <label className="mt-1 flex items-center gap-1 text-xs text-warm-gray-500">
      Vigencia
      <input
        key={`validity-${i.id}-${i.validity_months ?? ''}`}
        type="number"
        min="1"
        max="60"
        step="1"
        inputMode="numeric"
        placeholder="12"
        className="w-14 border border-beige-400 rounded p-1 text-sm text-dark"
        aria-label={`Vigencia en meses de ${i.name_es}`}
        defaultValue={i.validity_months ?? ''}
        onBlur={e => {
          const raw = e.target.value.trim()
          const next = raw === '' ? null : Number(raw)
          if (next === (i.validity_months ?? null)) return
          patchItem(i.id, { validity_months: next })
        }}
      />
      meses
    </label>
  )

  // Privilege membership cards are sold from the Privilege page, not the gift card shop.
  const soldOnSelect = (i: CatalogItem) => (
    <div>
      {i.kind !== 'monetary' ? (
        <span className="text-sm text-warm-gray-500">Gift Cards</span>
      ) : (
        <select
          className="w-28 border border-beige-400 rounded p-1.5 text-sm"
          aria-label={`Página donde se vende ${i.name_es}`}
          value={i.sold_on === 'privilege' ? 'privilege' : 'giftcards'}
          onChange={e => patchItem(i.id, { sold_on: e.target.value === 'privilege' ? 'privilege' : 'giftcards' })}
        >
          <option value="giftcards">Gift Cards</option>
          <option value="privilege">Privilege</option>
        </select>
      )}
      {validityInput(i)}
    </div>
  )

  const saleInput = (i: CatalogItem) => isLinked(i) ? (
    <div className="text-sm tabular-nums">
      {i.sale_amount_cents != null ? usd(i.sale_amount_cents) : usd(i.amount_cents)}
      <p className="text-xs text-warm-gray-500">Viene de Mindbody{mbOf(i) ? '' : ' (sin verificar)'}</p>
    </div>
  ) : (
    <div>
      <input
        key={`sale-${i.id}-${i.sale_amount_cents ?? ''}`}
        type="number"
        min="0"
        step="0.01"
        className="w-28 border border-beige-400 rounded p-1.5 text-sm disabled:opacity-50"
        disabled={i.kind === 'experience'}
        title={i.kind === 'experience' ? 'Solo para gift cards de valor' : undefined}
        aria-label={`Precio de oferta (opcional) de ${i.name_es}`}
        placeholder="Precio de oferta (opcional)"
        defaultValue={i.sale_amount_cents != null ? (i.sale_amount_cents / 100).toString() : ''}
        onBlur={e => {
          const raw = e.target.value.trim()
          const cents = raw === '' ? null : Math.round(Number(raw) * 100)
          if (cents !== null && (!Number.isFinite(cents) || cents <= 0 || cents >= i.amount_cents)) {
            setSaleErrors(prev => ({ ...prev, [i.id]: 'Debe ser menor que el valor' }))
            return
          }
          setSaleErrors(prev => {
            const { [i.id]: _drop, ...rest } = prev
            return rest
          })
          if (cents === (i.sale_amount_cents ?? null)) return
          patchItem(i.id, { sale_amount_cents: cents })
        }}
      />
      {i.kind === 'experience' && <p className="text-xs text-gray-500 mt-1">Solo para gift cards de valor</p>}
      {saleErrors[i.id] && <p className="text-xs text-red-600 mt-1" role="alert">{saleErrors[i.id]}</p>}
    </div>
  )

  const visibilityToggle = (i: CatalogItem) => (
    <button
      onClick={() => patchItem(i.id, { is_active: !i.is_active })}
      className="h-11 w-11 inline-flex items-center justify-center rounded-lg text-warm-gray-500 hover:text-dark hover:bg-beige"
      title={i.is_active ? 'Ocultar' : 'Mostrar'}
      aria-label={`${i.is_active ? 'Ocultar' : 'Mostrar'} ${i.name_es}`}
    >
      {i.is_active ? <Eye className="h-4 w-4 text-green-700" /> : <EyeOff className="h-4 w-4" />}
    </button>
  )

  // "Visible" comes first: showing and hiding a card is the everyday action,
  // and it must not sit off-screen when the table is wider than the window.
  const catalogColumns: Array<AdminColumn<CatalogItem>> = [
    { key: 'visible', header: 'Visible', render: visibilityToggle },
    { key: 'name', header: 'Nombre en la tienda', render: nameInput },
    { key: 'sold_on', header: 'Se vende en', render: soldOnSelect },
    {
      key: 'price',
      header: 'Valor de la tarjeta',
      cellClassName: 'tabular-nums',
      render: i => usd(i.amount_cents),
    },
    { key: 'sale', header: 'El cliente paga', render: saleInput },
    { key: 'mbid', header: 'Gift card en Mindbody', render: mbIdInput },
  ]

  const catalogCard = (i: CatalogItem) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {nameInput(i)}
          <p className="mt-1 text-sm text-warm-gray-500">
            {i.kind === 'monetary' ? 'Monto' : 'Experiencia'}
          </p>
        </div>
        {visibilityToggle(i)}
      </div>
      <p className="mt-1 text-2xl font-display font-semibold text-dark tabular-nums">
        {usd(i.amount_cents)}
      </p>
      <dl className="mt-3 space-y-1">
        <CardField label="Se vende en">{soldOnSelect(i)}</CardField>
        <CardField label="El cliente paga">{saleInput(i)}</CardField>
        <CardField label="Gift card en Mindbody">{mbIdInput(i)}</CardField>
        <CardField label="Estado">{i.is_active ? 'Visible' : 'Oculto'}</CardField>
      </dl>
    </>
  )

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-dark">Tienda Online de Gift Cards</h1>
        <p className="text-warm-gray-500 text-sm mt-1">
          La tienda se publica cuando el interruptor está activo Y las credenciales
          de Tilopay están configuradas en Vercel.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Ajustes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={settings.shop_enabled}
              onChange={(e) => setSettings({ ...settings, shop_enabled: e.target.checked })}
            />
            Tienda activa (visible y comprable en el sitio)
          </label>
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={settings.whatsapp_delivery_enabled}
              onChange={(e) =>
                setSettings({ ...settings, whatsapp_delivery_enabled: e.target.checked })
              }
            />
            Entrega por WhatsApp activa (requiere plantilla WATI aprobada)
          </label>
          {'pickup_enabled' in settings && (
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={!!settings.pickup_enabled}
                onChange={(e) => setSettings({ ...settings, pickup_enabled: e.target.checked })}
              />
              <span>
                Recoger en el spa activo
                <span className="block text-xs text-warm-gray-500">
                  Quien compra puede elegir recoger una tarjeta física en cualquiera de las ubicaciones activas
                  (menos la serie de la tienda). El correo que avisa a cada spa se pone en Gift Cards → Configuración.
                </span>
              </span>
            </label>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="label">Campaña de temporada</label>
              <select
                className={inputCls}
                value={settings.occasion_slug ?? ''}
                onChange={(e) =>
                  setSettings({ ...settings, occasion_slug: e.target.value || null })
                }
              >
                <option value="">Ninguna</option>
                <option value="navidad">Navidad</option>
                <option value="dic8">Día de la Madre (8 dic)</option>
                <option value="feb14">San Valentín</option>
              </select>
            </div>
            <div>
              <label className="label">Location ID (registro Mindbody)</label>
              <input
                type="number"
                className={inputCls}
                value={settings.default_mindbody_location_id}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    default_mindbody_location_id: Number(e.target.value),
                  })
                }
              />
            </div>
            <div>
              <label className="label">Secuencia de seriales</label>
              <select
                className={inputCls}
                value={settings.serial_config_id ?? ''}
                onChange={(e) =>
                  setSettings({ ...settings, serial_config_id: e.target.value || null })
                }
              >
                <option value="">Serie heredada (MW-000001)</option>
                {serialConfigs
                  .filter((c) => c.is_active)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.location_name} ({c.prefix}) · Mindbody {c.mindbody_location_id}
                    </option>
                  ))}
              </select>
              <p className="text-xs text-warm-gray-500 mt-1">
                Las ubicaciones se crean en Gift Cards → Configuración. La venta
                se registra en la sucursal Mindbody indicada arriba.
              </p>
            </div>
            <div>
              <label className="label">Correo de notificaciones</label>
              <input
                type="email"
                className={inputCls}
                value={settings.notify_email ?? ''}
                onChange={(e) => setSettings({ ...settings, notify_email: e.target.value })}
              />
            </div>
            {'treatments_mindbody_giftcard_id' in settings && (
              <div>
                <label className="label" htmlFor="treatments-mb-card">Tarjeta de Mindbody para gift cards de tratamientos</label>
                <select
                  id="treatments-mb-card"
                  className={inputCls}
                  value={settings.treatments_mindbody_giftcard_id ?? ''}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      treatments_mindbody_giftcard_id: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="">No vender gift cards de tratamientos</option>
                  {treatmentsCardChoices(mbProducts, settings.treatments_mindbody_giftcard_id).map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                {mbProducts === null && (
                  <p className="text-xs text-red-600 mt-1">No se pudo cargar la lista de tarjetas de Mindbody.</p>
                )}
                <p className="text-xs text-warm-gray-500 mt-1">
                  Es la tarjeta sin valor fijo que recepción usa para esta venta. Mientras esté vacío, &quot;Certificados de Regalo&quot; no aparece en la tienda.
                </p>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={saveSettings} disabled={isSaving}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span className="ml-2">Guardar ajustes</span>
            </Button>
            {status && <span className="text-sm text-warm-gray-500">{status}</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Catálogo ({catalog.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-warm-gray-500 mb-4">
            Cada artículo vende una gift card de Mindbody y toma de allá su valor y su
            precio. Muéstralo con el ojo cuando empiece la campaña y ocúltalo cuando termine.
          </p>
          {mbProducts ? (
            (() => {
              const addable = mbProducts.filter(p => mbSellable(p) && !linkedIds.has(p.id))
              return (
                <div className="mb-5 rounded-lg border border-beige bg-beige/30 p-3">
                  <label htmlFor="add-mb-card" className="label">Agregar una gift card de Mindbody a la tienda</label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <select
                      id="add-mb-card"
                      className={`${inputCls} sm:flex-1`}
                      value={addId}
                      onChange={e => { setAddId(e.target.value); setAddError(null) }}
                    >
                      <option value="">{addable.length ? 'Elige una gift card…' : 'Todas las gift cards vendibles ya están en el catálogo'}</option>
                      {addable.map(p => (
                        <option key={p.id} value={p.id}>{mbLabel(p)}</option>
                      ))}
                    </select>
                    <Button onClick={addFromMindbody} disabled={!addId || adding}>
                      {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                      <span className="ml-2">Agregar</span>
                    </Button>
                  </div>
                  <p className="text-xs text-warm-gray-500 mt-2">
                    Se agrega oculta, con el nombre, el valor y el precio que tiene en Mindbody. Luego puedes
                    cambiarle el nombre que ve el cliente. Las de cortesía o donación (precio 0) no aparecen.
                  </p>
                  {addError && <p className="text-xs text-red-600 mt-1" role="alert">{addError}</p>}
                </div>
              )
            })()
          ) : (
            <p className="mb-4 text-xs text-red-600" role="alert">
              No se pudo leer la lista de gift cards de Mindbody. Recarga la página; mientras tanto puedes escribir el ID a mano.
            </p>
          )}
          <AdminTable
            rows={catalog}
            columns={catalogColumns}
            rowKey={i => i.id}
            mobileCard={catalogCard}
            empty="El catálogo está vacío."
          />
        </CardContent>
      </Card>
    </div>
  )
}
