'use client'

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'

// What the ⓘ of a tile or a promotion opens in step 1: the description, what a
// promotion includes, and how to take it. Like the bag's conflict question, it
// sits over the panel (the site's modal would open underneath it), keeps Tab
// inside itself and closes on Escape without closing the panel (the panel
// skips handled keys).

export interface PanelDetails {
  title: string
  /** "60 min · $79". */
  meta: string
  /** Plain text; '' when there is none. */
  description: string
  /** A promotion's treatments by name; empty for a treatment. */
  includes: string[]
}

interface Props {
  locale: string
  details: PanelDetails
  /** How to take it: a button that chooses it, or the WhatsApp link. */
  action?: ReactNode
  onClose(): void
}

export function TreatmentDetailsDialog({ locale, details, action, onClose }: Props) {
  const en = locale === 'en'
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const textId = useId()

  // The view itself takes focus, so its title and text are what is read first.
  // When it goes away with the focus inside it, the ⓘ that opened it gets it
  // back; when choosing took that tile off the list, the panel does.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const box = ref.current
    const panel = box?.parentElement?.closest<HTMLElement>('[role="dialog"]') ?? null
    box?.focus({ preventScroll: true })
    return () => {
      const lost = document.activeElement === document.body || (box?.contains(document.activeElement) ?? false)
      if (lost) (opener?.isConnected ? opener : panel)?.focus({ preventScroll: true })
    }
  }, [])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    e.preventDefault() // the panel's own Tab trap skips handled keys
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') ?? [])]
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length
    items[to].focus()
  }

  return (
    <div className="absolute inset-0 z-20 flex items-end bg-black/40 p-3 md:items-center" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={details.description ? textId : undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full flex-col rounded-2xl bg-white p-5 shadow-2xl outline-none"
      >
        <h3 id={titleId} className="text-lg font-bold leading-snug text-dark">
          {details.title}
        </h3>
        {details.meta && <p className="mt-0.5 text-sm text-warm-gray">{details.meta}</p>}
        <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {details.description && (
            <p id={textId} className="text-sm leading-relaxed text-dark">
              {details.description}
            </p>
          )}
          {details.includes.length > 0 && (
            <>
              <p className={`text-[11px] font-semibold uppercase tracking-[0.08em] text-warm-gray ${details.description ? 'mt-4' : ''}`}>
                {en ? 'Includes' : 'Incluye'}
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-dark">
                {details.includes.map((n, i) => (
                  <li key={`${i}-${n}`}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="mt-4 flex shrink-0 flex-col gap-2">
          {action}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] text-sm text-warm-gray hover:text-dark hover:underline"
          >
            {en ? 'Close' : 'Cerrar'}
          </button>
        </div>
      </div>
    </div>
  )
}
