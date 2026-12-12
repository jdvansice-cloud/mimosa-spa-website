'use client'

import type { MarketingPayload } from '@/lib/kpis/marketing'
import type { CardDelivery, CardKind, CouplesStep, ShopStep } from '@/lib/kpis/marketingExtras'
import { CardBox, Label, money2, pct } from '../shared'
import { useT } from '../i18n'

// ===========================================
// Marketing page: the funnel bars every funnel on it draws, and the two
// blocks beside the main funnel: bookings for two and the online gift card
// shop. Each block shows its result first (from the database), then how the
// visits got there (from the site's own events).
// ===========================================

/** One bar per step; the % is against the step before. The last step is gold. */
export function FunnelBars({
  steps,
  labels,
}: {
  steps: ReadonlyArray<{ step: string; sessions: number }>
  labels: Record<string, string>
}) {
  const t = useT()
  const max = Math.max(...steps.map((s) => s.sessions), 1)
  return (
    <div className="mt-3 space-y-2">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].sessions : null
        const drop = prev && prev > 0 ? s.sessions / prev : null
        const isLast = i === steps.length - 1
        return (
          <div key={s.step}>
            <div className="flex items-baseline justify-between text-xs">
              <span className={isLast ? 'font-bold text-dark' : 'text-warm-gray-500'}>{t(labels[s.step])}</span>
              <span className="tabular-nums text-dark">
                <b>{s.sessions}</b>
                {drop !== null && <span className="text-warm-gray-500"> · {pct(drop)}</span>}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-beige-200 mt-0.5 overflow-hidden">
              <div
                className={`h-full rounded-full ${isLast ? 'bg-gold' : 'bg-spa-green'}`}
                style={{ width: `${Math.max(2, (100 * s.sessions) / max)}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}

const COUPLES_STEPS: Record<CouplesStep, string> = {
  entered: 'Entran a «Para dos»',
  chose: 'Eligen los dos tratamientos',
  bag: 'Llegan a la bolsa',
  booked: 'Reservan',
}

/** Bookings for two made on the site, and the visits that tried "Para dos". */
export function CouplesCard({ couples }: { couples: MarketingPayload['couples'] }) {
  const t = useT()
  const made = couples.bookings
  return (
    <CardBox>
      <Label info="parejas_online">{t('Reservas en pareja en línea')}</Label>
      {made ? (
        <>
          <p className="text-2xl font-bold text-dark tabular-nums mt-1">{made.made.toLocaleString('en-US')}</p>
          <p className="text-xs text-warm-gray-500 tabular-nums">
            {money2(made.value)} {t('sin ITBMS')}
            {made.cancelled > 0 && (
              <> · {made.cancelled} {t(made.cancelled === 1 ? 'cancelada' : 'canceladas')}</>
            )}
          </p>
        </>
      ) : (
        <p className="text-sm text-red-700 mt-1" role="status">{t('No se pudieron leer las reservas en pareja.')}</p>
      )}
      <div className="mt-3 border-t border-beige-200">
        <FunnelBars steps={couples.funnel} labels={COUPLES_STEPS} />
      </div>
      <p className="text-[10px] text-warm-gray-500 mt-3">
        {t('Visitas únicas en «Para dos» · el % es respecto al paso anterior · solo reservas hechas en el sitio')}
      </p>
    </CardBox>
  )
}

const SHOP_STEPS: Record<ShopStep, string> = {
  viewed: 'Ven la tienda',
  added: 'Agregan una tarjeta a la bolsa',
  checkout: 'Van a pagar',
  paid: 'Pagan',
}

const KIND_LABELS: Record<CardKind, string> = {
  giftcard: 'Gift Cards',
  certificate: 'Certificados de Regalo',
}

const DELIVERY_LABELS: Record<CardDelivery, string> = {
  email: 'Por correo',
  whatsapp: 'Por WhatsApp',
  pickup: 'Recoger en el spa',
  self: 'La entrega quien compra',
}

/** Cards paid in the online shop, and the visits that got that far. */
export function GiftCardsCard({ giftCards }: { giftCards: MarketingPayload['giftCards'] }) {
  const t = useT()
  const sales = giftCards.sales
  return (
    <CardBox>
      <Label info="giftcards_online">{t('Gift cards en línea')}</Label>
      {sales ? (
        <>
          <p className="text-2xl font-bold text-dark tabular-nums mt-1">{money2(sales.sold)}</p>
          <p className="text-xs text-warm-gray-500 tabular-nums">
            {sales.cards.toLocaleString('en-US')} {t(sales.cards === 1 ? 'tarjeta' : 'tarjetas')} ·{' '}
            {sales.orders.toLocaleString('en-US')} {t(sales.orders === 1 ? 'compra' : 'compras')} · {t('sin ITBMS')}
          </p>
          {sales.refunded.cards > 0 && (
            <p className="text-xs text-warm-gray-500 tabular-nums">
              {sales.refunded.cards} {t(sales.refunded.cards === 1 ? 'reembolsada' : 'reembolsadas')} (
              {money2(sales.refunded.amount)}), {t('fuera de estas cifras')}
            </p>
          )}

          <table className="w-full text-sm mt-3">
            <tbody className="divide-y divide-dashed divide-beige-300">
              {sales.byKind.map((k) => (
                <tr key={k.kind}>
                  <td className="py-1.5 pr-2 text-dark">
                    {t(KIND_LABELS[k.kind])}
                    {k.cardValue !== null && k.cards > 0 && (
                      <span className="block text-[11px] text-warm-gray-500 tabular-nums">
                        {t('saldo entregado')} {money2(k.cardValue)}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-warm-gray-500 align-top">{k.cards}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums font-bold text-dark align-top">{money2(k.sold)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mt-3">
            {sales.byDelivery.map((d) => (
              <div key={d.method} className="flex justify-between gap-2">
                <dt className="text-warm-gray-500">{t(DELIVERY_LABELS[d.method])}</dt>
                <dd className="tabular-nums text-dark font-bold">{d.cards}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-sm text-red-700 mt-1" role="status">{t('No se pudieron leer las ventas de gift cards.')}</p>
      )}
      <div className="mt-3 border-t border-beige-200">
        <FunnelBars steps={giftCards.funnel} labels={SHOP_STEPS} />
      </div>
      <p className="text-[10px] text-warm-gray-500 mt-3">
        {t('Ventas por día de pago · visitas únicas en cada paso · no cambian con la sucursal elegida')}
      </p>
    </CardBox>
  )
}
