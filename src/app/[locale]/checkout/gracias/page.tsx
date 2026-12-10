import Link from 'next/link'
import { Check, Calendar, Gift, Clock } from 'lucide-react'
import { signOrderNumber } from '@/lib/giftshop/sign'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { ClearBagOnMount } from '@/components/checkout/ClearBagOnMount'
import { RefreshWhilePreparing } from '@/components/checkout/RefreshWhilePreparing'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'
import { FEATURES, SITE_URL } from '@/lib/nav'
import { BookedSummary } from '@/components/checkout/BookedSummary'
import { BookingCompletedOnce } from '@/components/checkout/BookingCompletedOnce'
import { isPaidStatus, giftForwardUrl } from '@/lib/giftshop/thankYou'
import { PREPARING_WINDOW_MS, thankYouCards, type IssuedCard } from '@/lib/giftshop/thankYouCards'
import { pickupSpas } from '@/lib/giftshop/pickupBranches'
import { positionLabel } from '@/lib/giftshop/cardNumbering'
import { usd, usdWhole } from '@/lib/money'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'

export const dynamic = 'force-dynamic'
export const metadata = { robots: { index: false, follow: false } }

const money = usd

// Unified-order confirmation. Details load only with a valid HMAC (?k=).
export default async function CheckoutGraciasPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ o?: string; k?: string }>
}) {
  const { locale } = await params
  const { o, k } = await searchParams
  const en = locale === 'en'

  let order: {
    order_number: string
    status: string
    buyer_name: string | null
    buyer_email: string | null
    total_cents: number
    notes: string | null
    location_id: number
    captured_at: string | null
  } | null = null
  let items: Array<{
    id: string
    item_type: string
    name_es: string
    name_en: string | null
    total_cents: number
    tax_cents: number
    gc_catalog_item_id: string | null
    appointment_start: string | null
    gc_recipient_name: string | null
    gc_recipient_email: string | null
    gc_recipient_phone: string | null
    gc_delivery_method: string | null
    gc_delivery_date: string | null
    gc_face_value_cents: number | null
    gc_pickup_config_id?: string | null
  }> = []

  let children: IssuedCard[] = []
  const tokens = new Map<string, string>()
  const treatments = new Map<string, string>()
  const spaNames = new Map<string, string>()
  // The page reloads itself while cards are being issued, so it reads the
  // database many times over. A read that fails must not leave what it shows
  // then (an unconfirmed payment, no cards) standing: it asks again. A signed
  // link always names an order that exists, so finding none is a failed read.
  let readFailed = false

  if (o && k && k === signOrderNumber(o)) {
    const supabase = ordersAdminClient()
    const { data } = await supabase
      .from('orders')
      .select('id, order_number, status, buyer_name, buyer_email, total_cents, notes, location_id, captured_at')
      .eq('order_number', o)
      .single()
    order = data
    if (!data) readFailed = true
    if (data) {
      const { data: rows, error: rowsError } = await supabase
        .from('order_items')
        // tax_cents and gc_catalog_item_id predate the treatment-card migration:
        // a gift card line with no catalogue item is a treatment card, whose tax is shown.
        .select('id, item_type, name_es, name_en, total_cents, tax_cents, gc_catalog_item_id, appointment_start, gc_recipient_name, gc_recipient_email, gc_recipient_phone, gc_delivery_method, gc_delivery_date, gc_face_value_cents')
        .eq('order_id', data.id)
        .order('sort_order')
      if (rowsError) readFailed = true
      items = rows ?? []
      // A pick-up card's spa. Asked only when a card is picked up: the column
      // comes from a hand-run migration, and an order without one reads what it
      // always did. A failed read leaves the page saying "el spa", nothing more.
      if (items.some(i => i.gc_delivery_method === 'pickup')) {
        const { data: spaRows } = await supabase
          .from('order_items')
          .select('id, gc_pickup_config_id')
          .eq('order_id', data.id)
          .eq('gc_delivery_method', 'pickup')
        const spaById = new Map((spaRows ?? []).map(r => [r.id as string, r.gc_pickup_config_id as string | null]))
        items = items.map(i => (spaById.has(i.id) ? { ...i, gc_pickup_config_id: spaById.get(i.id) } : i))
        const spas = await pickupSpas(supabase, [...spaById.values()])
        for (const [id, spa] of spas) spaNames.set(id, spa.name)
      }
      // Children are `<order>-G<n>`; escape LIKE wildcards in the number.
      const prefix = `${o}-G`.replace(/[\\%_]/g, c => `\\${c}`)
      const { data: kids, error: kidsError } = await supabase
        .from('gc_orders')
        .select('id, order_number, status, recipient_name, recipient_email, recipient_phone, delivery_email, delivery_whatsapp, scheduled_send_at, buyer_email, gift_card_id, item_name, receipt_sent_at')
        .like('order_number', `${prefix}%`)
        .order('order_number')
      if (kidsError) {
        console.error('gracias: children query failed', kidsError)
        readFailed = true
      }
      children = (kids ?? []) as IssuedCard[]
      const cardIds = children.map(c => c.gift_card_id).filter((x): x is string => !!x)
      if (cardIds.length > 0) {
        const { data: cards, error: cardsError } = await supabase
          .from('gift_cards')
          .select('id, view_token, serial, gift_treatment_names')
          .in('id', cardIds)
        if (cardsError) readFailed = true
        for (const c of cards ?? []) {
          if (c.view_token) tokens.set(c.id, c.view_token)
          const held = formatTreatmentNames(c.gift_treatment_names, '\n')
          if (held) treatments.set(c.id, held)
        }
      }
    }
  }

  const confirmation = order?.notes?.match(/MIM-[A-Z0-9]+/)?.[0]
  const services = items.filter(i => i.item_type === 'service')
  const giftCards = items.filter(i => i.item_type === 'gift_card')
  const slot = services[0]?.appointment_start
  const loc = en ? 'en' : 'es'
  // The buyer arrives as soon as the payment is recorded; the cards are issued
  // after that. Each one is listed from the purchase's own lines and gets its
  // link when it exists (the page reloads itself meanwhile).
  const gift = thankYouCards({
    orderNumber: order?.order_number ?? '',
    buyer: { name: order?.buyer_name ?? null, email: order?.buyer_email ?? null },
    lines: giftCards,
    issued: children,
    tokens,
    treatments,
    spaNames,
    paidAt: order?.captured_at ?? null,
    now: new Date(),
    locale: loc,
  })

  // A real order that is not paid yet (authorized, cancelled, expired…):
  // never claim payment and never empty the bag.
  if (!order || !isPaidStatus(order.status)) {
    return (
      <div className="min-h-[70vh] bg-cream flex items-center justify-center px-4 py-16">
        {readFailed && <RefreshWhilePreparing forMs={PREPARING_WINDOW_MS} />}
        <div className="bg-white rounded-3xl shadow-card p-8 md:p-10 max-w-md w-full text-center">
          <div className="w-14 h-14 bg-gold/15 rounded-full flex items-center justify-center mx-auto mb-4">
            <Clock className="h-7 w-7 text-gold-600" />
          </div>
          <h1 className="text-2xl font-display font-semibold text-dark mb-2">
            {en ? 'We are confirming your payment…' : 'Estamos confirmando tu pago…'}
          </h1>
          <p className="text-sm text-warm-gray mb-5">
            {en
              ? 'This can take a minute. Do not pay again — we will email you as soon as it is confirmed.'
              : 'Puede tardar un minuto. No pagues de nuevo — te escribimos por correo apenas se confirme.'}
          </p>
          {/* The appointment booked before the gift cards went to payment stands either way. */}
          {FEATURES.bookingPanel && <BookedSummary locale={locale} />}
          {order && (
            <div className="bg-beige/60 rounded-xl p-4 text-sm text-left mb-6">
              <div className="flex justify-between">
                <span className="text-warm-gray">{en ? 'Order' : 'Pedido'}</span>
                <span className="font-mono">{order.order_number}</span>
              </div>
            </div>
          )}
          <div className="flex flex-col items-center gap-3">
            <WhatsAppBookingLink
              cta="checkout_confirming"
              variant="link"
              message={
                en
                  ? `Hi, I paid online and my order${order ? ` ${order.order_number}` : ''} is still confirming.`
                  : `Hola, pagué en línea y mi pedido${order ? ` ${order.order_number}` : ''} sigue en confirmación.`
              }
            />
            <Link href={`/${locale}`} className="text-sm text-gold-600 hover:text-gold-700 font-medium inline-flex items-center min-h-[44px]">
              {en ? 'Back to home' : 'Volver al inicio'}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-[70vh] bg-cream flex items-center justify-center px-4 py-16">
      <ClearBagOnMount
        orderNumber={order?.order_number}
        valueCents={order?.total_cents}
        locale={locale}
      />
      {/* Booking panel: a paid order with an appointment is a booking paid online. */}
      {FEATURES.bookingPanel && services.length > 0 && (
        <BookingCompletedOnce orderNumber={order.order_number} locale={locale} locationId={order.location_id} />
      )}
      {(readFailed || (giftCards.length > 0 && gift.preparing)) && (
        <RefreshWhilePreparing forMs={PREPARING_WINDOW_MS} />
      )}
      <div className="bg-white rounded-3xl shadow-card p-8 md:p-10 max-w-md w-full text-center">
        <div className="w-14 h-14 bg-green-600 rounded-full flex items-center justify-center mx-auto mb-4">
          <Check className="h-7 w-7 text-white" strokeWidth={3} />
        </div>
        <h1 className="text-2xl font-display font-semibold text-dark mb-2">
          {en ? 'Payment received!' : '¡Pago recibido!'}
        </h1>
        {order ? (
          <>
            <p className="text-sm text-warm-gray mb-5">
              {services.length > 0
                ? en
                  ? 'Your appointment is confirmed — we also sent it to your WhatsApp.'
                  : 'Tu cita está confirmada — también la enviamos a tu WhatsApp.'
                : gift.receiptSent
                  ? en
                    ? `We sent the receipt to ${order.buyer_email}.`
                    : `Enviamos el comprobante a ${order.buyer_email}.`
                  : en
                    ? `Your receipt will reach ${order.buyer_email} in a few minutes.`
                    : `El comprobante llega a ${order.buyer_email} en unos minutos.`}
            </p>
            {/* An appointment booked at checkout to be paid at the spa, its gift cards paid here. */}
            {FEATURES.bookingPanel && <BookedSummary locale={locale} />}
            <div className="bg-beige/60 rounded-xl p-4 text-sm text-left space-y-2 mb-6">
              <div className="flex justify-between">
                <span className="text-warm-gray">{en ? 'Order' : 'Pedido'}</span>
                <span className="font-mono">{order.order_number}</span>
              </div>
              {confirmation && (
                <div className="flex justify-between">
                  <span className="text-warm-gray">{en ? 'Booking' : 'Reserva'}</span>
                  <span className="font-mono">{confirmation}</span>
                </div>
              )}
              {slot && (
                <div className="flex items-center gap-2 text-dark">
                  <Calendar className="h-4 w-4 text-gold-600 shrink-0" />
                  <span className="capitalize">
                    {new Date(slot).toLocaleString(en ? 'en-US' : 'es-PA', {
                      timeZone: 'America/Panama',
                      weekday: 'long', day: 'numeric', month: 'long',
                      hour: 'numeric', minute: '2-digit', hour12: true,
                    })}
                  </span>
                </div>
              )}
              {items.map((i, idx) => (
                <div key={idx} className="flex justify-between gap-3">
                  <span className="text-warm-gray flex items-center gap-1.5">
                    {i.item_type === 'gift_card' && <Gift className="h-3.5 w-3.5 shrink-0 text-gold-600" />}
                    <span>
                      {en && i.name_en ? i.name_en : i.name_es}
                      {i.gc_recipient_name ? ` · ${i.gc_recipient_name}` : ''}
                      {i.item_type === 'gift_card' && i.gc_face_value_cents && i.gc_face_value_cents > i.total_cents ? (
                        // "Compra 1,000, recibe 1,350": confirm what the card is worth.
                        <span className="text-rose-700"> · {en ? 'get' : 'recibe'} {usdWhole(i.gc_face_value_cents)}</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="shrink-0">{money(i.total_cents)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-dark/10 pt-2 font-bold">
                <span>Total</span>
                <span>{money(order.total_cents)}</span>
              </div>
            </div>
            {giftCards.length > 0 && (
              <div className="space-y-3 mb-4 text-left">
                {gift.cards.map(card => {
                  const giftUrl = card.token ? `${SITE_URL}/gift/${card.token}` : null
                  return (
                    <div key={card.key} className="border border-gold/30 rounded-xl p-4">
                      {/* With several cards, number each box and name its card:
                          two cards for the same person read identically otherwise. */}
                      {card.position && (
                        <p className="text-xs font-semibold uppercase tracking-wide text-warm-gray mb-1 break-words">
                          <span className="text-gold-700">{positionLabel(card.position, loc)}</span>
                          {card.name ? ` · ${card.name}` : ''}
                        </p>
                      )}
                      {card.valueLine && (
                        <p className="text-sm font-medium text-dark mb-1 break-words">{card.valueLine}</p>
                      )}
                      {card.treatments && (
                        <ul className="text-xs text-warm-gray mb-2 list-disc pl-4 space-y-0.5 break-words">
                          {card.treatments.split('\n').map((t, i) => (
                            <li key={i}>{t}</li>
                          ))}
                        </ul>
                      )}
                      <p className="text-sm text-dark mb-3 break-words">{card.sentence}</p>
                      {card.token && giftUrl ? (
                        <div className="flex flex-col gap-1">
                          <Link
                            href={`/gift/${card.token}`}
                            className="text-sm text-gold-600 hover:text-gold-700 font-medium inline-flex items-center min-h-[44px]"
                          >
                            {en ? 'View gift card' : 'Ver gift card'}
                          </Link>
                          {card.selfDelivery && (
                            <a
                              href={giftForwardUrl(giftUrl, loc)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-sm text-gold-600 hover:text-gold-700 font-medium inline-flex items-center min-h-[44px]"
                            >
                              {en ? 'Send by WhatsApp' : 'Enviar por WhatsApp'}
                            </a>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-warm-gray" role="status">
                          {card.waitingNote}
                        </p>
                      )}
                    </div>
                  )
                })}
                <p className="text-xs text-warm-gray">
                  {en
                    ? 'A receipt for the gift card goes to your email; the invoice is issued when it is redeemed.'
                    : 'Por la gift card recibes un recibo por correo; la factura se emite al canjearla.'}
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-warm-gray mb-6">
            {en
              ? 'Your payment was processed. Check your email for the details.'
              : 'Tu pago fue procesado. Revisa tu correo para los detalles.'}
          </p>
        )}
        <div>
          <Link href={`/${locale}`} className="text-sm text-gold-600 hover:text-gold-700 font-medium">
            {en ? 'Back to home' : 'Volver al inicio'}
          </Link>
        </div>
      </div>
    </div>
  )
}
