'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Calendar, Check, MapPin, MessageCircle, User } from 'lucide-react'
import { BOOKED_KEY, couplesPeople, parseBooked, type BookedRecord } from '@/lib/bookingPanel/afterReserve'
import { sendBookingConversion, whenGtag } from '@/lib/bookingPanel/adsConversion'
import { appointmentView } from '@/lib/bookingPanel/appointmentView'
import { getWhatsAppUrl } from '@/lib/utils'
import { track } from '@/lib/track'

// The appointment just booked to be paid at the spa, from sessionStorage
// 'mimosa-booked' (or handed in by checkout). 'page' is the whole
// confirmation of /checkout/reservada; 'section' is the box on the thank-you
// page above the gift cards, and on checkout if the cards then fail to pay.
// Nothing of the appointment shows when the key is missing. A couples booking
// says so, names the two ("Juan y María", "Tú" when the booker's name is not
// known) and lists each one's treatment.

const PHONE = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || '50764049464'

// sessionStorage has no change event within the tab: read once per render.
const subscribe = () => () => {}
const readStored = (): string | null => {
  try {
    return window.sessionStorage.getItem(BOOKED_KEY)
  } catch {
    return null
  }
}
/** While hydrating: not known yet (renders nothing, never a flash of "missing"). */
const notReadYet = (): undefined => undefined

export function BookedSummary({
  locale,
  variant = 'section',
  record,
}: {
  locale: string
  variant?: 'page' | 'section'
  /** The record checkout already holds; read from storage when not given. */
  record?: BookedRecord | null
}) {
  const en = locale === 'en'
  const raw = useSyncExternalStore(subscribe, readStored, notReadYet)
  const stored = useMemo(() => (raw === undefined ? undefined : parseBooked(raw)), [raw])
  const booked = record ?? stored

  // Google Ads hears of each booking once, as it does from the booking widget.
  useEffect(() => {
    if (!booked) return
    let storage: Storage | undefined
    try {
      storage = window.sessionStorage
    } catch {
      storage = undefined
    }
    return whenGtag((gtag) => sendBookingConversion(booked, { gtag, storage }), () => window.gtag)
  }, [booked])

  if (booked === undefined) return null
  if (!booked) {
    return variant === 'page' ? (
      <Link href={`/${locale}`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-gold-600 hover:text-gold-700">
        {en ? 'Back to home' : 'Volver al inicio'}
      </Link>
    ) : null
  }

  const v = appointmentView(booked.session, locale)
  const people = couplesPeople(booked, en)
  const couplesTitle = en ? 'Couples appointment confirmed!' : '¡Cita en pareja confirmada!'
  const names = people?.names ? <p className="mb-1 text-sm font-medium text-dark">{people.names}</p> : null
  const payAtSpa = en ? 'You pay at the spa on the day of your visit.' : 'Pagas en el spa el día de tu visita.'
  const details = (
    <div className="space-y-2 rounded-xl bg-beige/60 p-4 text-left text-sm">
      {booked.confirmationNumber && (
        <div className="flex justify-between gap-3">
          <span className="text-warm-gray">{en ? 'Booking' : 'Reserva'}</span>
          <span className="font-mono">{booked.confirmationNumber}</span>
        </div>
      )}
      <p className="flex items-center gap-2 text-dark">
        <Calendar className="h-4 w-4 shrink-0 text-gold-600" aria-hidden />
        {v.when}
      </p>
      <p className="flex items-center gap-2 text-dark">
        <MapPin className="h-4 w-4 shrink-0 text-gold-600" aria-hidden />
        {v.spa}
      </p>
      {v.therapist && (
        <p className="flex items-center gap-2 text-dark">
          <User className="h-4 w-4 shrink-0 text-gold-600" aria-hidden />
          {en ? `With ${v.therapist}` : `Con ${v.therapist}`}
        </p>
      )}
      <ul className="border-t border-dark/10 pt-2 text-dark">
        {people
          ? // One line per person, keyed by position (both may have the same treatment).
            people.lines.map((line, i) => (
              <li key={i}>{line.who ? `${line.who}: ${line.treatment}` : line.treatment}</li>
            ))
          : v.treatments.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </div>
  )

  if (variant === 'section') {
    return (
      <section className="mb-6 rounded-xl border border-gold/30 p-4 text-left" aria-label={en ? 'Your appointment' : 'Tu cita'}>
        <h2 className="text-base font-display font-semibold text-dark">
          {people ? couplesTitle : en ? 'Your appointment is booked' : 'Tu cita quedó reservada'}
        </h2>
        {names}
        <p className="mb-3 text-sm text-warm-gray">{payAtSpa}</p>
        {details}
      </section>
    )
  }

  const message = booked.confirmationNumber
    ? en
      ? `Hi, I have booking ${booked.confirmationNumber}.`
      : `Hola, tengo la reserva ${booked.confirmationNumber}.`
    : en
      ? 'Hi, I just booked an appointment.'
      : 'Hola, acabo de reservar una cita.'

  return (
    <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-card md:p-10">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-600">
        <Check className="h-7 w-7 text-white" strokeWidth={3} aria-hidden />
      </div>
      <h1 className="mb-2 text-2xl font-display font-semibold text-dark">
        {people ? couplesTitle : en ? 'Booking confirmed!' : '¡Reserva confirmada!'}
      </h1>
      {names}
      <p className="mb-5 text-sm text-warm-gray">{payAtSpa}</p>
      {details}
      <div className="mt-6 flex flex-col items-center gap-1">
        <a
          href={getWhatsAppUrl(PHONE, message)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => track('whatsapp_click', { meta: { cta: 'booking_reserved' } })}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-dark/70 underline underline-offset-4 hover:text-dark"
        >
          <MessageCircle className="h-4 w-4 text-[#25D366]" aria-hidden />
          {en ? 'Message us on WhatsApp' : 'Escríbenos por WhatsApp'}
        </a>
        <Link href={`/${locale}`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-gold-600 hover:text-gold-700">
          {en ? 'Back to home' : 'Volver al inicio'}
        </Link>
      </div>
    </div>
  )
}
