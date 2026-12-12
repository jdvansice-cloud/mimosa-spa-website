'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useBagStore, type BagSession } from '@/lib/bag/store'
import { sessionServices } from '@/lib/bag/appointmentPrice'
import { afterReserve, BOOKED_KEY, bookedRecord, type BookedRecord } from '@/lib/bookingPanel/afterReserve'
import { reserveOutcome, reserveRequestBody, type ReserveOutcome } from '@/lib/bookingPanel/reserveOutcome'
import { clearStoredGiftCode, readStoredGiftCode } from '@/lib/giftshop/giftCode'
import { clearStoredOfferCode, readStoredOfferCode } from '@/lib/bookingPanel/reservarParams'
import { track } from '@/lib/track'

// Pay at the spa (spec section 6): book the bag's appointment through
// POST /api/checkout/reserve, then either show the confirmation or, with gift
// cards beside it, pay the cards as a gift-card-only order. The appointment
// leaves the bag as soon as it is booked, so a retry never books it twice.

interface PayAtSpaOptions {
  locale: string
  /** 401: the session is gone (expired, other device); show the sign-in again. */
  onSignInNeeded(): void
  /** 409 timeUnavailable: the time of this appointment (the bag's, as sent) was taken since it went into the bag. */
  onSlotLost(lost: BagSession): void
  /** 409 with a reason: the rules now want this appointment paid online. */
  onMustPayOnline(): void
  /** The error line; null clears it. */
  onError(message: string | null): void
  /** A couples appointment whose companion's name the route refused: the error goes under that field. */
  onCompanionNameError?(message: string): void
  /** Booked: whatever the page holds for paying the appointment online (a code, gift card balances) goes. */
  onBooked(): void
  /** Pay the gift cards left in the bag (today's submit, appointment left out). */
  payGiftCards(): Promise<void>
}

export function usePayAtSpa(o: PayAtSpaOptions) {
  const router = useRouter()
  const en = o.locale === 'en'
  const [reserving, setReserving] = useState(false)
  /** Booked with nothing else to pay: on the way to the confirmation page. */
  const [leaving, setLeaving] = useState(false)
  /** Booked, and the gift cards beside it went to payment. */
  const [booked, setBooked] = useState<BookedRecord | null>(null)
  const busy = useRef(false)

  /**
   * `companionName`: a couples appointment's companion, checked by checkout
   * (companionNameOk) before this runs; it goes only in the request body and in
   * the tab's booked record, never in the bag, a log or analytics.
   * `bookerName`: the signed-in client's first name, for that record's "{booker} y {companion}".
   */
  const reserve = async (opts?: { companionName?: string; bookerName?: string }) => {
    const { session, giftCards, clearSession } = useBagStore.getState()
    if (!session || busy.current) return
    busy.current = true
    setReserving(true)
    o.onError(null)
    try {
      let outcome: ReserveOutcome
      try {
        const res = await fetch('/api/checkout/reserve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reserveRequestBody(session, readStoredGiftCode(), opts?.companionName, readStoredOfferCode())),
        })
        outcome = reserveOutcome(res.status, await res.json().catch(() => null), en)
      } catch {
        outcome = { kind: 'error', message: en ? 'Connection error. Try again.' : 'Error de conexión. Intenta de nuevo.' }
      }

      switch (outcome.kind) {
        case 'sign-in':
          o.onSignInNeeded()
          return
        case 'slot-lost':
          o.onSlotLost(session)
          return
        case 'pay-online':
          o.onError(outcome.message)
          o.onMustPayOnline()
          return
        case 'error':
          if (outcome.field === 'companionName' && o.onCompanionNameError) o.onCompanionNameError(outcome.message)
          else o.onError(outcome.message)
          return
      }

      const couples = !!session.couples
      const record = bookedRecord(
        outcome.confirmationNumber,
        session,
        new Date(),
        couples ? opts?.companionName : undefined,
        couples ? opts?.bookerName : undefined,
      )
      try {
        window.sessionStorage.setItem(BOOKED_KEY, JSON.stringify(record))
      } catch {
        // storage unavailable: the confirmation page shows only its links
      }
      clearStoredGiftCode() // it rode into the appointment note
      clearStoredOfferCode() // checked and, when it held, noted on the appointment
      track('booking_completed', {
        locale: o.locale,
        locationId: session.locationId,
        // Every treatment of the appointment (two for a couple), never a name.
        meta: {
          payment: 'spa',
          services: sessionServices(session).length,
          giftCards: giftCards.length,
          ...(couples ? { mode: 'couples' } : {}),
        },
      })
      o.onBooked()
      const next = afterReserve({ giftCards })
      if (next.next === 'confirmation') setLeaving(true) // before the bag empties: no "Tu bolsa está vacía" flash
      if (next.clearAppointment) clearSession()
      if (next.next === 'confirmation') {
        router.push(`/${o.locale}/checkout/reservada`)
        return
      }
      setBooked(record)
      await o.payGiftCards()
    } finally {
      busy.current = false
      setReserving(false)
    }
  }

  return { reserve, reserving, leaving, booked }
}
