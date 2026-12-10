'use client'

import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { Loader2 } from 'lucide-react'
import type { BagSession } from '@/lib/bag/store'
import { conflictMessage } from '@/lib/bookingPanel/appointmentConflict'

// Asked by "Agregar a la bolsa" when the bag already holds another
// appointment (one appointment per bag): add the new treatments to it, or
// replace it. It sits over the panel, keeps Tab inside itself and closes on
// Escape without closing the panel (the panel skips handled keys).

interface Props {
  locale: string
  /** The appointment already in the bag. */
  session: BagSession
  /** "Añadir a esa cita" is reading the bag spa's lists. */
  busy?: boolean
  /** Without it there is no "Añadir a esa cita" (see canAddToAppointment). */
  onAdd?(): void
  onReplace(): void
  onCancel(): void
}

export function AppointmentConflictDialog({ locale, session, busy = false, onAdd, onReplace, onCancel }: Props) {
  const en = locale === 'en'
  const ref = useRef<HTMLDivElement>(null)
  const messageId = useId()

  // Focus the first choice; when the dialog goes away with the focus inside
  // it, give it back to what opened it (the panel's button).
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const box = ref.current
    box?.querySelector<HTMLElement>('button')?.focus()
    return () => {
      const lost = document.activeElement === document.body || (box?.contains(document.activeElement) ?? false)
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    e.preventDefault() // the panel's own Tab trap skips handled keys
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('button') ?? [])]
    if (buttons.length === 0) return
    const at = buttons.indexOf(document.activeElement as HTMLElement)
    const to = e.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : (at + 1) % buttons.length
    buttons[to].focus()
  }

  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/40 p-3 md:items-center" onClick={onCancel}>
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={messageId}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full rounded-2xl bg-white p-5 shadow-2xl"
      >
        <p id={messageId} className="text-base leading-snug text-dark">
          {conflictMessage(session, locale, !!onAdd)}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              aria-disabled={busy}
              aria-busy={busy}
              className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gold px-4 text-base font-bold text-dark shadow-sm transition-colors hover:bg-gold-600 aria-disabled:cursor-wait"
            >
              {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {en ? 'Add to that appointment' : 'Añadir a esa cita'}
            </button>
          )}
          <button
            type="button"
            onClick={onReplace}
            className="min-h-[48px] rounded-xl border border-gray-300 bg-white px-4 text-base text-dark transition-colors hover:bg-beige-100"
          >
            {en ? 'Replace' : 'Reemplazar'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] text-sm text-warm-gray hover:text-dark hover:underline"
          >
            {en ? 'Cancel' : 'Cancelar'}
          </button>
        </div>
      </div>
    </div>
  )
}
