'use client'

// The look of the homepage "Reserva directo" strip: stateless pieces that
// BookDirectStrip lays out and wires to the taps.
import type { ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { KNOWN_SPAS } from '@/lib/bookingPanel/spas'
import { timeChipLabel, type NextTime } from '@/lib/home/nextTimes'
import { cn } from '@/lib/utils'

/** Phones: a row between hairlines, as in the mockup. Computers: a card in the grid. */
export const rowClass =
  'flex items-center gap-3 py-3 md:rounded-xl md:border md:border-beige-200 md:bg-white md:p-3 md:shadow-card'
export const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-600'
// Chips and their placeholder share one width (labels measure 125-132 px), so a row doesn't jump when times arrive.
const CHIP_WIDTH = 'min-w-[8.5rem]'
const chipClass = cn(
  'inline-flex min-h-9 flex-none items-center justify-center whitespace-nowrap rounded-full text-xs font-semibold text-dark transition-colors',
  CHIP_WIDTH,
  focusRing,
)

/** Photo (a quiet brand block when there is none), name, "{min} min · $price". */
export function CardBody({ photo, name, meta }: { photo: string | null; name: string; meta: string }) {
  return (
    <>
      <span className="relative block h-14 w-14 flex-none overflow-hidden rounded-lg bg-beige-300 md:h-16 md:w-16">
        {photo && <Image src={photo} alt="" fill sizes="64px" className="object-cover" />}
      </span>
      <span className="min-w-0">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-dark">{name}</span>
        {meta && <span className="mt-0.5 block text-xs text-warm-gray">{meta}</span>}
      </span>
    </>
  )
}

/** The card's own tap target (the chip beside it is another). */
export function CardButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left disabled:opacity-60', focusRing)}
    >
      {children}
    </button>
  )
}

/** A whole card linking to /reservar (booking panel off). */
export function LinkRow({ href, onClick, children }: { href: string; onClick: () => void; children: ReactNode }) {
  return (
    <li className={rowClass}>
      <Link href={href} onClick={onClick} className={cn('flex min-w-0 flex-1 items-center gap-3 rounded-lg', focusRing)}>
        {children}
        <ChevronRight aria-hidden className="ml-auto h-4 w-4 flex-none text-warm-gray-400" />
      </Link>
    </li>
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
