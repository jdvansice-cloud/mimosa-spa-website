'use client'

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ChevronLeft, X } from 'lucide-react'

// The booking panel's frame: a sheet from the bottom on phones, a drawer on the
// right from `md` up (like the bag). It owns what every step shares: "Paso N de 4"
// with its bar, ✕, the focus trap, Escape, the page lock and giving focus back.
// Each step renders <PanelBody> (with <PanelHeading>) and <PanelFooter> inside it.

const MD_UP = '(min-width: 768px)'
const subscribeMd = (cb: () => void) => {
  const mq = window.matchMedia(MD_UP)
  mq.addEventListener('change', cb)
  return () => mq.removeEventListener('change', cb)
}
const isMdUp = () => window.matchMedia(MD_UP).matches

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0)
}

function focusHeading(root: HTMLElement | null) {
  const target = root?.querySelector<HTMLElement>('[data-panel-heading]') ?? root
  target?.focus({ preventScroll: true })
}

interface PanelFrameProps {
  open: boolean
  locale: string
  /** "Paso N de 4" and its bar; left out on a frame that is not one of the steps (ReservarParams' gate). */
  step?: number
  /** How many steps the counter and its bar count; 4 unless a mode has fewer (couples: 3). */
  of?: number
  onClose: () => void
  /** The header's "‹"; leave out where there is no step before (step 1, reschedule's step 3). */
  onBack?: () => void
  children: ReactNode
}

export function PanelFrame({ open, locale, step, of = 4, onClose, onBack, children }: PanelFrameProps) {
  const en = locale === 'en'
  const panelRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const mdUp = useSyncExternalStore(subscribeMd, isMdUp, () => false)
  const reduceMotion = useReducedMotion()

  // On open: remember who opened it (a layout effect, so before the step's
  // heading takes focus in the passive effect below) and lock the page behind.
  // On close: unlock.
  useLayoutEffect(() => {
    if (!open) return
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [open])

  // On close: give focus back to the opener. This must be a passive cleanup: a
  // layout cleanup runs inside React's mutation phase, and React then restores
  // focus to what had it before the commit (the step's heading, still in the DOM
  // while the panel animates out). Passive cleanups run after that restore.
  // A closed-by-navigation opener is gone from the page, so it isn't focused.
  useEffect(() => {
    if (!open) return
    return () => {
      const opener = openerRef.current
      openerRef.current = null
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])

  // Each step's question takes focus, so keyboard and screen reader follow the step.
  useEffect(() => {
    if (open) focusHeading(panelRef.current)
  }, [open, step])

  // Escape closes; Tab and Shift+Tab stay inside the panel.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return // an inner control (a menu, a dialog) handled it
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      const panel = panelRef.current
      if (e.key !== 'Tab' || !panel) return
      const items = focusables(panel)
      const active = document.activeElement
      if (items.length === 0) {
        e.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (!active || !panel.contains(active)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (!items.includes(active as HTMLElement)) {
        // Focus sits on something Tab skips (the step's heading, the panel): go to its neighbour.
        e.preventDefault()
        const after = items.find((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
        const before = [...items]
          .reverse()
          .find((el) => active.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)
        ;(e.shiftKey ? (before ?? last) : (after ?? first)).focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const away = mdUp ? { x: '100%' } : { y: '100%' }
  const here = mdUp ? { x: 0 } : { y: 0 }

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="booking-panel-backdrop"
            className="fixed inset-0 z-[70] bg-black/50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            key="booking-panel"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={en ? 'Book an appointment' : 'Reservar una cita'}
            tabIndex={-1}
            className="fixed inset-x-0 bottom-0 top-10 z-[80] flex flex-col overflow-hidden rounded-t-[18px] bg-white shadow-2xl outline-none md:inset-y-0 md:left-auto md:right-0 md:w-full md:max-w-md md:rounded-none"
            initial={away}
            animate={here}
            exit={away}
            transition={{ type: 'tween', duration: reduceMotion ? 0 : 0.25 }}
          >
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-gray-200 md:hidden" aria-hidden />
            <div className="flex shrink-0 items-center gap-2 border-b border-beige-300 px-2 py-1 md:py-2">
              {onBack ? (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label={en ? 'Previous step' : 'Paso anterior'}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-warm-gray hover:text-dark"
                >
                  <span className="grid h-8 w-8 place-items-center rounded-full border border-beige-300">
                    <ChevronLeft className="h-4 w-4" />
                  </span>
                </button>
              ) : (
                <span className="w-2 shrink-0" aria-hidden />
              )}
              {step !== undefined ? (
                <>
                  <p className="whitespace-nowrap text-[11px] uppercase tracking-[0.08em] text-warm-gray">
                    {en ? `Step ${step} of ${of}` : `Paso ${step} de ${of}`}
                  </p>
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-beige" aria-hidden>
                    <div
                      className="h-full rounded-full bg-gold-600 transition-[width] duration-300"
                      style={{ width: `${(Math.min(of, Math.max(1, step)) / of) * 100}%` }}
                    />
                  </div>
                </>
              ) : (
                <span className="flex-1" aria-hidden />
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label={en ? 'Close' : 'Cerrar'}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-warm-gray hover:bg-beige-100 hover:text-dark"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

/** A step's scrolling content. */
export function PanelBody({ children }: { children: ReactNode }) {
  return <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-4">{children}</div>
}

/** A step's question; it takes focus when the step shows. */
export function PanelHeading({ id, title, sub }: { id?: string; title: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h2
        id={id}
        data-panel-heading
        tabIndex={-1}
        className="font-display text-[1.75rem] font-semibold leading-tight text-dark outline-none"
      >
        {title}
      </h2>
      {sub && <p className="mt-1 text-sm leading-snug text-warm-gray">{sub}</p>}
    </div>
  )
}

interface PanelFooterProps {
  locale: string
  /** "80 min" on the left, "$108 + ITBMS" on the right. */
  summary?: { left: string; right: string }
  /** Shows "Atrás" beside the main button. */
  onBack?: () => void
  onNext: () => void
  /** Defaults to "Siguiente". */
  nextLabel?: string
  nextDisabled?: boolean
  /** The id of a line about the main button (an error it should be read with). */
  nextDescribedBy?: string
}

/** The bar fixed at the bottom: the summary line, Atrás and the step's main button. */
export function PanelFooter({ locale, summary, onBack, onNext, nextLabel, nextDisabled, nextDescribedBy }: PanelFooterProps) {
  const en = locale === 'en'
  return (
    <div className="shrink-0 border-t border-beige-300 bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
      {summary && (
        <div className="mb-2 flex items-baseline justify-between gap-3 text-sm text-warm-gray">
          <span>{summary.left}</span>
          <b className="text-dark">{summary.right}</b>
        </div>
      )}
      <div className="flex gap-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="min-h-[48px] w-24 shrink-0 rounded-xl border border-gray-300 bg-white text-sm text-dark transition-colors hover:bg-beige-100"
          >
            {en ? 'Back' : 'Atrás'}
          </button>
        )}
        <button
          type="button"
          onClick={onNext}
          disabled={nextDisabled}
          aria-describedby={nextDescribedBy}
          className="min-h-[48px] flex-1 rounded-xl bg-gold px-4 text-base font-bold text-dark shadow-sm transition-colors hover:bg-gold-600 disabled:cursor-not-allowed disabled:bg-gold-100 disabled:text-warm-gray-400 disabled:shadow-none"
        >
          {nextLabel ?? (en ? 'Next' : 'Siguiente')}
        </button>
      </div>
    </div>
  )
}
