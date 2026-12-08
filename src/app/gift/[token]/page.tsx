import { notFound } from 'next/navigation'
import Link from 'next/link'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { GiftBarcode } from '@/components/giftshop/GiftBarcode'
import { cardFace } from '@/lib/giftshop/cardFace'
import { TREATMENT_CARD_NOTE } from '@/lib/giftshop/treatmentCard'
import { conditionsForDatedCard, validityMonthLabel } from '@/lib/giftshop/validity'
import GiftPicture from '@/components/giftshop/GiftPicture'
import { pictureKind } from '@/lib/giftshop/giftPicture'
import { pictureSourceForCard } from '@/lib/giftshop/giftPictureCard'
import { isMissingColumn } from '@/lib/giftshop/missingColumn'

export const dynamic = 'force-dynamic'

// The title stays the gift card one for every card: a title that follows the
// kind needs generateMetadata, which would read the card a second time.
export const metadata = {
  title: 'Tu Gift Card | Mimosa Spa Retreat',
  robots: { index: false, follow: false },
}

// The canonical digital gift card. Non-localized route (like /cita) so the
// URL in delivery emails and WATI template buttons is stable. The redemption
// code late-binds: Mindbody barcode when registered, our serial otherwise.
export default async function GiftViewPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  if (!token || token.length < 8) notFound()

  const supabase = giftshopAdminClient()
  const { data: card } = await supabase
    .from('gift_cards')
    .select(
      'id, serial, recipient_name, buyer_name, amount_cents, gift_treatment_names, print_amount, message, mindbody_barcode_id, expires_at, voided_at, redeemed_at'
    )
    .eq('view_token', token)
    .single()
  if (!card) notFound()

  const { data: settings } = await supabase
    .from('giftcard_settings')
    .select('conditions_es')
    .eq('is_active', true)
    .limit(1)
    .single()

  // The sender name lives on the order. This page is where the recipient gets
  // the code, so a failed read of it never breaks the page: the buyer's name
  // stands in (the picture route is stricter on purpose).
  let order: { from_name?: string | null } | null = null
  try {
    const { data, error } = await supabase
      .from('gc_orders')
      .select('from_name')
      .eq('gift_card_id', card.id)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (error) {
      // A database that has not run the from_name migration is expected, not news.
      if (!isMissingColumn(error)) console.error('gift page: sender name not read:', error.message ?? error.code)
    } else {
      order = data
    }
  } catch (e) {
    console.error('gift page: sender name not read:', e instanceof Error ? e.message : e)
  }

  const face = cardFace(card)
  const kind = pictureKind(card)
  const isCertificate = kind === 'certificate'
  // Spanish gender: "este certificado ... anulado" but "esta gift card ... anulada".
  const thing = isCertificate ? 'certificado de regalo' : 'gift card'
  const esta = isCertificate ? 'Este' : 'Esta'
  const ending = isCertificate ? 'o' : 'a'
  const thingEn = isCertificate ? 'gift certificate' : 'gift card'
  const code = card.mindbody_barcode_id || card.serial
  // Split like the printed label does: big whole number, small raised $ and
  // cents (renderLabelCanvas.ts uses Lato 700 with the sup at 52%).
  const amountWhole = Math.floor(card.amount_cents / 100).toLocaleString('en-US')
  const amountCents = card.amount_cents % 100
  const voided = !!card.voided_at
  const redeemed = !!card.redeemed_at
  // Month and year only (owner, 4 Dec 2026): the day adds nothing for the holder.
  const expiry = card.expires_at ? validityMonthLabel(card.expires_at) || null : null
  // The card's own date is printed above the conditions, so a general
  // "12 meses" line is left out where it would say something different.
  const conditions = conditionsForDatedCard(settings?.conditions_es ?? [], !!expiry && !redeemed)

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md">
          <div className="bg-white rounded-3xl shadow-elevated overflow-hidden">
            {/* Header */}
            <div className="bg-dark text-center py-6">
              <p className="font-display text-3xl text-cream">Mimosa</p>
              <p className="text-[10px] tracking-[0.3em] uppercase text-cream/60">
                Spa Retreat
              </p>
            </div>

            <div className="p-8 text-center">
              {voided ? (
                <div className="py-8">
                  <p className="text-xl font-display font-semibold text-dark mb-2">
                    Tarjeta no válida
                  </p>
                  <p className="text-sm text-warm-gray">
                    {esta} {thing} fue anulad{ending}. Escríbenos por WhatsApp si crees que es
                    un error. · This {thingEn} was voided.
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-sm text-warm-gray mb-3">
                    {isCertificate
                      ? 'Tu certificado de regalo · Your gift certificate'
                      : 'Tu gift card · Your gift card'}
                  </p>
                  <GiftPicture kind={kind} source={pictureSourceForCard(card, order)} className="mb-3" />
                  <a
                    href={`/gift/${token}/imagen?descargar=1`}
                    className="inline-block text-xs text-warm-gray underline mb-5"
                  >
                    Guardar imagen · Save image
                  </a>
                  {face.treatments && face.showAmount && (
                    <p className="font-body font-bold text-5xl leading-none text-dark flex items-start justify-center gap-0.5 mb-5">
                      <span className="text-[52%] leading-none pt-[0.18em]">$</span>
                      <span className="tabular-nums tracking-tight">{amountWhole}</span>
                      {amountCents > 0 && (
                        <span className="text-[52%] leading-none pt-[0.18em] tabular-nums">
                          {String(amountCents).padStart(2, '0')}
                        </span>
                      )}
                    </p>
                  )}
                  {face.showNote && (
                    <p className="text-xs text-warm-gray mb-5">
                      {TREATMENT_CARD_NOTE.es} · {TREATMENT_CARD_NOTE.en}
                    </p>
                  )}

                  {redeemed ? (
                    <p className="text-sm font-medium text-warm-gray bg-beige rounded-xl py-3 mb-4">
                      {esta} {thing} ya fue canjead{ending} · Already redeemed
                    </p>
                  ) : (
                    <div className="bg-beige/60 rounded-2xl p-5 mb-4">
                      <p className="text-xs text-warm-gray mb-3">
                        Muestra este código al pagar en el spa · Show this code when
                        paying at the spa
                      </p>
                      <GiftBarcode code={code} />
                      <p className="font-mono text-lg font-bold tracking-widest text-dark mt-2">
                        {code}
                      </p>
                    </div>
                  )}

                  {expiry && !redeemed && (
                    <p className="text-xs text-warm-gray mb-4">
                      Válida hasta · Valid until: {expiry}
                    </p>
                  )}

                  <Link
                    href={`/es/reservar?gc=${encodeURIComponent(code)}`}
                    className="inline-flex items-center justify-center px-8 py-3 bg-gold text-dark font-semibold rounded-full hover:bg-gold/90 transition-colors"
                  >
                    Reservar mi cita · Book my appointment
                  </Link>
                  <p className="text-[11px] text-warm-gray mt-3 max-w-xs mx-auto">
                    Elige tu tratamiento y horario; presenta este código al pagar en el
                    spa. · Choose your treatment and time; show this code when paying at
                    the spa.
                  </p>
                  <ol className="text-left text-xs text-warm-gray mt-5 max-w-xs mx-auto space-y-1.5">
                    <li>1. Reserva tu cita en línea o por WhatsApp · Book online or via WhatsApp</li>
                    <li>2. Ven al spa el día de tu cita · Come to the spa on the day</li>
                    <li>3. Presenta este código al pagar · Show this code when paying</li>
                  </ol>
                </>
              )}
            </div>

            {/* Conditions */}
            {conditions.length > 0 && !voided && (
              <div className="px-8 pb-6">
                <ul className="text-[11px] text-warm-gray space-y-1 border-t border-beige pt-4">
                  {conditions.map((c: string, i: number) => (
                    <li key={i}>· {c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        <p className="text-center text-xs text-warm-gray mt-4">
          Mimosa Spa Retreat · Costa del Este & San Francisco ·{' '}
          <a href="https://www.mimosaretreat.com" className="underline">
            mimosaretreat.com
          </a>
        </p>
      </div>
    </main>
  )
}
