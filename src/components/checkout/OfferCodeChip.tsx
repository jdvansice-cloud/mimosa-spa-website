'use client'

import { useEffect, useState } from 'react'
import { Tag } from 'lucide-react'
import { readStoredOfferCode } from '@/lib/bookingPanel/reservarParams'
import { offerChipLine, type OfferChipLine } from '@/lib/mailer/offerChip'

// Checkout's line for an offer code from an email (/reservar?oferta=CODE),
// before the client confirms: "Oferta: <name>" when it holds for the
// appointment's day, or why not (a Mon–Thu offer on a Friday). Asked again
// when the day changes. No stored code, or no clear answer from
// GET /api/offers/check: nothing shows. Never in the way of booking: the
// reserve route checks the code again and books with or without it.

interface OfferCodeChipProps {
  /** The appointment's day, YYYY-MM-DD in Panama. */
  date: string
  /** The signed-in client: a new one is asked for again. */
  clientId: number
  locale: string
  className?: string
}

export function OfferCodeChip({ date, clientId, locale, className }: OfferCodeChipProps) {
  const en = locale === 'en'
  // The answer for one day and client: a line for another day is never shown.
  const [answer, setAnswer] = useState<{ key: string; line: OfferChipLine | null } | null>(null)
  const key = `${clientId}|${date}`

  useEffect(() => {
    const code = readStoredOfferCode()
    if (!code) return
    let cancelled = false
    const query = new URLSearchParams({ code, date })
    fetch(`/api/offers/check?${query}`)
      .then(async (res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setAnswer({ key, line: offerChipLine(data, en) })
      })
      .catch(() => {
        if (!cancelled) setAnswer({ key, line: null })
      })
    return () => {
      cancelled = true
    }
  }, [key, date, en])

  const line = answer?.key === key ? answer.line : null
  if (!line) return null

  return (
    <p
      role="status"
      className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
        line.ok ? 'bg-gold/15 text-dark' : 'bg-amber-50 text-amber-800'
      } ${className ?? ''}`}
    >
      <Tag className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{line.text}</span>
    </p>
  )
}
