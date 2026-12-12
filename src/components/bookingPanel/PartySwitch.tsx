'use client'

import { useEffect, useRef } from 'react'
import { Heart } from 'lucide-react'
import { FEATURES } from '@/lib/nav'
import { couplesOffered } from '@/lib/bookingPanel/couplesStep'
import { reportPartySwitch } from '@/lib/bookingPanel/partySwitch'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import type { PanelTreatment } from '@/lib/bookingPanel/types'

// Step 1's "Para mí / Para dos" (spec 2026-12-09 couples §6.1), under the
// heading. Offered only in book or couples mode, when FEATURES.couplesBooking is
// on or the panel was opened by /reservar?couples=1, and once at least one
// ticked treatment of 60 or 90 minutes exists; otherwise nothing renders.

// Switching swaps step 1's whole screen (StepTreatment <-> StepCouples), and the
// tapped button goes with it: the new screen's switch takes the focus back.
let refocus: 'one' | 'two' | null = null

/** Whether step 1 may ask which treatments are ticked for two: the flag, or the couples address this page. */
export function useCouplesWanted(): boolean {
  const unlocked = useBookingPanel((s) => s.couplesUnlocked)
  return FEATURES.couplesBooking || unlocked
}

export function PartySwitch({ locale, eligible }: { locale: string; eligible: readonly PanelTreatment[] }) {
  const en = locale === 'en'
  const mode = useBookingPanel((s) => s.mode)
  const unlocked = useBookingPanel((s) => s.couplesUnlocked)
  const setParty = useBookingPanel((s) => s.setParty)
  const oneRef = useRef<HTMLButtonElement>(null)
  const twoRef = useRef<HTMLButtonElement>(null)
  const offered = couplesOffered({ flag: FEATURES.couplesBooking, unlocked, mode, eligibleCount: eligible.length })

  useEffect(() => {
    if (!offered || refocus === null) return
    ;(refocus === 'two' ? twoRef : oneRef).current?.focus({ preventScroll: true })
    refocus = null
  }, [offered])

  if (!offered) return null

  const two = mode === 'couples'
  const choose = (party: 'one' | 'two') => {
    if (party === (two ? 'two' : 'one')) return
    refocus = party
    setParty(party, eligible)
    const { entry, location } = useBookingPanel.getState()
    reportPartySwitch(locale, { party, entry, eligible: eligible.length, locationId: location?.id })
  }
  const option = (on: boolean) =>
    `flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-sm text-dark transition-colors ${
      on ? 'border-[1.5px] border-gold-600 bg-gold-50 font-bold' : 'border border-beige-300 bg-white hover:border-gold-600'
    }`

  return (
    <div role="group" aria-label={en ? 'Who is the appointment for?' : '¿Para quién es la cita?'} className="mb-4 flex gap-2">
      <button ref={oneRef} type="button" aria-pressed={!two} onClick={() => choose('one')} className={option(!two)}>
        {en ? 'For me' : 'Para mí'}
      </button>
      <button ref={twoRef} type="button" aria-pressed={two} onClick={() => choose('two')} className={option(two)}>
        <Heart aria-hidden className={`h-4 w-4 shrink-0 ${two ? 'fill-gold-600 text-gold-600' : 'text-gold-700'}`} />
        {en ? 'For two' : 'Para dos'}
      </button>
    </div>
  )
}
