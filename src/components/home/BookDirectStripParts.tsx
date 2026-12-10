'use client'

// The look of the homepage "Reserva directo" strip: stateless pieces that
// BookDirectStrip lays out and wires to the taps.
import type { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ChevronRight, Info } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { KNOWN_SPAS } from '@/lib/bookingPanel/spas'
import { timeChipLabel, type NextTime } from '@/lib/home/nextTimes'
import { cn } from '@/lib/utils'

/**
 * Phones: a row between hairlines, as in the mockup. Computers: a card in the grid.
 * `relative`: the card's own tap target (its name) is stretched over it.
 */
export const rowClass =
  'relative flex items-center gap-3 py-3 md:rounded-xl md:border md:border-beige-200 md:bg-white md:p-3 md:shadow-card'
export const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-600'
// The name's tap target covers the whole card; the chip and the ⓘ sit above it (z-10).
const stretched =
  "after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-gold-600"
const nameClass = 'line-clamp-2 text-sm font-semibold leading-snug text-dark'
// Chips and their placeholder share one width (labels measure 125-132 px), so a row doesn't jump when times arrive.
const CHIP_WIDTH = 'min-w-[8.5rem]'
const chipClass = cn(
  'relative z-10 inline-flex min-h-9 flex-none items-center justify-center whitespace-nowrap rounded-full text-xs font-semibold text-dark transition-colors',
  CHIP_WIDTH,
  focusRing,
)

/**
 * Photo (a quiet brand block when there is none), the name (`title`: the
 * card's tap target, or plain text), "{min} min · $price" and the ⓘ.
 */
export function CardBody({ photo, title, meta, info }: { photo: string | null; title: ReactNode; meta: string; info?: ReactNode }) {
  return (
    <>
      <span className="relative block h-14 w-14 flex-none overflow-hidden rounded-lg bg-beige-300 md:h-16 md:w-16">
        {photo && <Image src={photo} alt="" fill sizes="64px" className="object-cover" />}
      </span>
      <span className="min-w-0 flex-1">
        {title}
        {(meta || info) && (
          <span className="mt-0.5 flex items-center gap-1 text-xs text-warm-gray">
            {meta && <span>{meta}</span>}
            {info}
          </span>
        )}
      </span>
    </>
  )
}

/** The name of a card with no tap target of its own (a promotion reception books). */
export function CardName({ children }: { children: ReactNode }) {
  return <span className={nameClass}>{children}</span>
}

/** The card's own tap target: its name, stretched over the whole card (the chip and the ⓘ are others). */
export function CardButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn('block w-full text-left disabled:opacity-60', stretched)}>
      <span className={nameClass}>{children}</span>
    </button>
  )
}

/** The name as a link to /reservar, stretched over the card (booking panel off). */
export function CardLink({ href, onClick, children }: { href: string; onClick: () => void; children: ReactNode }) {
  return (
    <Link href={href} onClick={onClick} className={cn('block', stretched)}>
      <span className={nameClass}>{children}</span>
    </Link>
  )
}

/** The arrow at the end of a card that links to /reservar. */
export function LinkArrow() {
  return <ChevronRight aria-hidden className="ml-auto h-4 w-4 flex-none text-warm-gray-400" />
}

/** The ⓘ beside "{min} min · $price": opens the card's details. */
export function InfoButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      className={cn(
        'relative z-10 -my-2 inline-flex h-8 w-8 flex-none items-center justify-center rounded-full text-warm-gray transition-colors hover:text-dark',
        focusRing,
      )}
    >
      <Info aria-hidden className="h-4 w-4" />
    </button>
  )
}

export interface CardDetailsContent {
  name: string
  meta: string
  description: string
  /** A promotion's treatments; empty for a treatment. */
  includes: string[]
}

/** The card's details: its description, a promotion's treatments, and how to book it. */
export function CardDetails({
  content,
  lang,
  action,
  onClose,
}: {
  content: CardDetailsContent | null
  lang: 'es' | 'en'
  action?: ReactNode
  onClose: () => void
}) {
  return (
    <Modal isOpen={content !== null} onClose={onClose} title={content?.name} size="md">
      {content && (
        <div>
          {content.meta && <p className="text-sm text-warm-gray">{content.meta}</p>}
          {content.description && <p className="mt-3 text-sm leading-relaxed text-dark">{content.description}</p>}
          {content.includes.length > 0 && (
            <>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-warm-gray">
                {lang === 'en' ? 'Includes' : 'Incluye'}
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-dark">
                {content.includes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          )}
          {action && <div className="mt-6">{action}</div>}
        </div>
      )}
    </Modal>
  )
}

/** While the spa's times load: the chip's room, kept so the rows don't jump. */
export function ChipPlaceholder() {
  return <span aria-hidden className={cn('h-9 flex-none rounded-full bg-beige motion-safe:animate-pulse', CHIP_WIDTH)} />
}

/** No time in the next days: "Ver horarios". */
export function SeeTimesChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(chipClass, 'border border-beige-300 bg-white px-3 hover:border-gold')}>
      {label}
    </button>
  )
}

/** Rendered only once the spa's answer arrived, so always after mount: "now" is the visitor's clock. */
export function TimeChip({ at, lang, onClick }: { at: NextTime; lang: 'es' | 'en'; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(chipClass, 'gap-0.5 bg-gold-100 pl-3 pr-2 hover:bg-gold-200')}>
      {timeChipLabel(at, new Date(), lang)}
      <ChevronRight aria-hidden className="h-3.5 w-3.5" />
    </button>
  )
}

/** The two spas side by side; none marked until the remembered one is read (`spaId` null). */
export function SpaToggle({
  label,
  spaId,
  onChoose,
  className,
}: {
  label: string
  spaId: number | null
  onChoose: (id: number) => void
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex rounded-full bg-beige p-0.5 text-[11px] md:text-xs', className)}>
      {KNOWN_SPAS.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-pressed={s.id === spaId}
          onClick={() => onChoose(s.id)}
          className={cn(
            'min-h-8 whitespace-nowrap rounded-full px-2.5 transition-colors md:px-3',
            focusRing,
            s.id === spaId ? 'bg-white font-semibold text-dark shadow-sm' : 'text-warm-gray hover:text-dark',
          )}
        >
          {s.name}
        </button>
      ))}
    </div>
  )
}
