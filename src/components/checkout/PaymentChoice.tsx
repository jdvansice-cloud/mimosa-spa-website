'use client'

import { useEffect, useId, useRef } from 'react'
import type { PaymentChoices } from '@/lib/bookingPanel/paymentChoices'
import type { PayChoice } from '@/lib/bookingPanel/checkoutTotals'
import { CANCEL_RULE, giftCardsLine, onlineDiscountLine, reasonLine } from '@/lib/bookingPanel/paymentNotes'
import { stepConfirmMeta } from '@/lib/bookingPanel/funnelMeta'
import { track } from '@/lib/track'

// "¿Cómo quieres pagar tu cita?" at checkout, for a bag with an appointment:
// the choices paymentChoices allows (a radio group, one or two cards), why only
// one shows when the client is told, the gift cards paid now, and the
// cancellation rule before paying online (spec section 6).

interface PaymentChoiceProps {
  locale: string
  choices: PaymentChoices
  selected: PayChoice
  onSelect(choice: PayChoice): void
  peakDays: number[]
  /** The online discount's percent while it applies (on, and no code applied); 0 otherwise. */
  onlineDiscountPercent: number
  giftCards: { count: number; cents: number }
  /** The name SignIn gave, once signed in at checkout (R9). */
  bookingAs?: string | null
  /** For booking_step_confirm. */
  locationId?: number
  /** A couples appointment: booking_step_confirm carries mode couples. */
  couples?: boolean
  disabled?: boolean
}

const COPY: Record<PayChoice, { es: [string, string]; en: [string, string] }> = {
  online: {
    es: ['Pagar en línea ahora', 'Tu cita queda confirmada y pagada.'],
    en: ['Pay online now', 'Your appointment is confirmed and paid.'],
  },
  spa: {
    es: ['Pagar en el spa', 'Pagas el día de tu visita.'],
    en: ['Pay at the spa', 'You pay on the day of your visit.'],
  },
}

export function PaymentChoice({
  locale,
  choices,
  selected,
  onSelect,
  peakDays,
  onlineDiscountPercent,
  giftCards,
  bookingAs,
  locationId,
  couples,
  disabled,
}: PaymentChoiceProps) {
  const en = locale === 'en'
  const id = useId()

  // booking_step_confirm: the payment choice was shown, once per checkout.
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    track('booking_step_confirm', {
      locale,
      locationId,
      meta: stepConfirmMeta(choices, !!couples),
    })
  }, [locale, locationId, choices, couples])

  const options = (['online', 'spa'] as const).filter((c) => choices[c])
  const reason = reasonLine(choices.reason, peakDays, en)
  const discount = onlineDiscountLine(onlineDiscountPercent, en)
  const gifts = giftCardsLine(giftCards.count, giftCards.cents, en)

  return (
    <section className="rounded-2xl bg-white p-6 shadow-card">
      <fieldset disabled={disabled}>
        <legend className="mb-1 text-lg font-display font-semibold text-dark">
          {en ? 'How would you like to pay for your appointment?' : '¿Cómo quieres pagar tu cita?'}
        </legend>
        {bookingAs && (
          <p className="mb-3 text-xs text-warm-gray">{en ? `Booking as ${bookingAs}` : `Reservando como ${bookingAs}`}</p>
        )}
        <div className="mt-3 space-y-2">
          {options.map((c) => {
            const on = selected === c
            const [title, line] = COPY[c][en ? 'en' : 'es']
            const descId = `${id}-${c}-desc`
            return (
              <label
                key={c}
                className={`relative block min-h-[44px] cursor-pointer rounded-2xl py-3 pl-11 pr-4 transition-colors ${
                  on ? 'border-[1.5px] border-gold-600 bg-gold-50' : 'border border-beige-300 bg-white hover:border-gold-600'
                }`}
              >
                <input
                  type="radio"
                  name={`${id}-pay`}
                  value={c}
                  checked={on}
                  onChange={() => onSelect(c)}
                  aria-describedby={descId}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className={`absolute left-4 top-[15px] grid h-[18px] w-[18px] place-items-center rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-gold-600 peer-focus-visible:ring-offset-2 ${
                    on ? 'border-[1.5px] border-gold-600 bg-white' : 'border-[1.5px] border-beige-500'
                  }`}
                >
                  {on && <span className="h-2 w-2 rounded-full bg-gold-600" />}
                </span>
                <span className="block text-sm font-bold text-dark">{title}</span>
                <span id={descId} className="block text-sm text-warm-gray">
                  {line}
                  {c === 'online' && discount && (
                    <span className="mt-1 block w-fit rounded-full bg-gold-100 px-2 py-0.5 text-xs font-bold text-gold-700">
                      {discount}
                    </span>
                  )}
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>

      {reason && <p className="mt-3 text-sm text-dark">{reason}</p>}
      {gifts && (
        <p className="mt-3 rounded-xl border border-dashed border-beige-500 bg-cream px-3 py-2.5 text-sm text-dark">{gifts}</p>
      )}
      {selected === 'online' && (
        <p className="mt-3 text-xs text-warm-gray">{en ? CANCEL_RULE.en : CANCEL_RULE.es}</p>
      )}
    </section>
  )
}
