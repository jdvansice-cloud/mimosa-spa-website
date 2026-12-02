'use client'

import { useEffect, useState } from 'react'
import { ShoppingBag } from 'lucide-react'
import { FEATURES } from '@/lib/nav'
import { useBagStore } from '@/lib/bag/store'
import { usdWhole } from '@/lib/money'

// Buy a Privilege card from the Privilege page. A Privilege card is a gift
// card worth more than it costs ("compra 500, recibe 625"), flagged in the
// admin as sold on this page. It goes into the same bag and checkout as any
// gift card; the buyer receives it by email with the receipt.

interface PrivilegeItem {
  id: string
  name_es: string
  name_en: string
  amount_cents: number
  sale_amount_cents: number | null
  default_design_slug?: string | null
}

const money = usdWhole

export function PrivilegeBuy({ locale }: { locale: string }) {
  // The bag is the only way to pay for these: nothing to show until it is live.
  if (!FEATURES.giftShop || !FEATURES.bag) return null
  return <PrivilegeBuyInner locale={locale} />
}

function PrivilegeBuyInner({ locale }: { locale: string }) {
  const en = locale === 'en'
  const [items, setItems] = useState<PrivilegeItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [holder, setHolder] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState(false)
  const addGiftCard = useBagStore((s) => s.addGiftCard)
  const openBag = useBagStore((s) => s.openBag)

  useEffect(() => {
    let alive = true
    fetch('/api/giftcards/catalog?page=privilege')
      .then((r) => r.json())
      .then((data) => {
        if (alive && data?.shopEnabled && Array.isArray(data.items)) setItems(data.items)
      })
      .catch(() => {
        // The page still offers WhatsApp below; no purchase block is shown.
      })
    return () => {
      alive = false
    }
  }, [])

  if (items.length === 0) return null
  const selected = items.find((i) => i.id === selectedId) ?? null
  const priceOf = (i: PrivilegeItem) => i.sale_amount_cents ?? i.amount_cents

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (!selected) return
    const name = holder.trim()
    if (!name) {
      setError(en ? 'Enter the cardholder name.' : 'Escribe el nombre del titular.')
      return
    }
    addGiftCard({
      catalogItemId: selected.id,
      name: en ? selected.name_en : selected.name_es,
      amountCents: priceOf(selected),
      ...(selected.sale_amount_cents ? { faceValueCents: selected.amount_cents } : {}),
      recipientName: name.slice(0, 80),
      // The buyer is the holder: the card arrives with their receipt.
      deliveryMethod: 'self',
      designSlug: selected.default_design_slug ?? undefined,
    })
    setError(null)
    setAdded(true)
    openBag()
  }

  return (
    <section
      aria-labelledby="privilege-buy-title"
      className="mb-10 rounded-2xl border border-gold/50 bg-white p-5 text-left shadow-card sm:p-6"
    >
      <h2 id="privilege-buy-title" className="text-center font-display text-xl font-semibold text-dark">
        {en ? 'Buy your Privilege card online' : 'Compra tu Privilege en línea'}
      </h2>
      <p className="mt-1 text-center text-sm text-warm-gray-700">
        {en
          ? 'Pay by card and receive it by email right away.'
          : 'Paga con tarjeta y recíbela por correo al instante.'}
      </p>

      <div
        className={`mt-4 grid gap-3 ${items.length > 1 ? 'sm:grid-cols-2' : ''}`}
        role="radiogroup"
        aria-label={en ? 'Privilege card' : 'Tarjeta Privilege'}
      >
        {items.map((i) => {
          const isOn = i.id === selectedId
          return (
            <button
              key={i.id}
              type="button"
              role="radio"
              aria-checked={isOn}
              aria-label={
                i.sale_amount_cents
                  ? `${en ? i.name_en : i.name_es}: ${en ? 'buy' : 'compra'} ${money(priceOf(i))}, ${en ? 'get' : 'recibe'} ${money(i.amount_cents)}`
                  : `${en ? i.name_en : i.name_es}: ${money(priceOf(i))}`
              }
              onClick={() => {
                setSelectedId(i.id)
                setAdded(false)
                setError(null)
              }}
              className={`min-h-[44px] rounded-xl border p-4 text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-gold ${
                isOn ? 'border-gold bg-gold/10 ring-1 ring-gold' : 'border-beige bg-white hover:border-gold'
              }`}
            >
              <span className="block text-sm font-semibold text-dark">{en ? i.name_en : i.name_es}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-lg font-bold leading-none text-gold-600">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-warm-gray">
                    {en ? 'Buy' : 'Compra'}
                  </span>
                  {money(priceOf(i))}
                </span>
                {i.sale_amount_cents ? (
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
                    {en ? 'Get' : 'Recibe'} {money(i.amount_cents)}
                  </span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>

      {selected && (
        <form onSubmit={add} className="mt-4" noValidate>
          <label htmlFor="privilege-holder" className="mb-1.5 block text-sm font-medium text-dark">
            {en ? 'Cardholder name' : 'Nombre del titular'}
          </label>
          <input
            id="privilege-holder"
            type="text"
            autoComplete="name"
            maxLength={80}
            value={holder}
            onChange={(e) => {
              setHolder(e.target.value)
              if (error) setError(null)
            }}
            aria-invalid={!!error}
            aria-describedby={error ? 'privilege-holder-error' : undefined}
            className="min-h-[44px] w-full rounded-lg border border-beige bg-white px-3 py-3 text-base focus:border-gold focus:outline-none focus:ring-2 focus:ring-gold/50 aria-[invalid=true]:border-red-400 sm:text-sm"
          />
          {error && (
            <p id="privilege-holder-error" role="alert" className="mt-1 text-sm text-red-600">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gold px-5 py-3 text-sm font-semibold text-dark hover:bg-gold-600"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden />
            {en ? 'Add to bag' : 'Agregar a la bolsa'} · {money(priceOf(selected))}
          </button>
          <p className="mt-2 text-xs text-warm-gray-700" role="status" aria-live="polite">
            {added
              ? en
                ? 'Added to your bag. Pay from the bag to receive it.'
                : 'Agregada a tu bolsa. Paga desde la bolsa para recibirla.'
              : en
                ? 'It arrives by email with your receipt, ready to use at either spa.'
                : 'Te llega por correo con tu recibo, lista para usar en cualquiera de nuestros spas.'}
          </p>
        </form>
      )}
    </section>
  )
}
