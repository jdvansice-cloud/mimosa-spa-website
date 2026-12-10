'use client'

import { useId } from 'react'
import { Clock, Info } from 'lucide-react'

// One treatment in step 1's lists, as the old booking widget showed it: its
// name, the price large, its length, and an ⓘ for the description. The name
// is the tile's tap target, stretched over the whole tile; the ⓘ sits above it.

interface Props {
  name: string
  /** "Masaje" / "Facial" / "Ritual", on a tile of the mixed recommendations list. */
  kind?: string | null
  /** "$79", or "Desde $79" when the treatment has more than one length. */
  price: string
  /** "60 min" or "60 · 90 min"; '' when no length is known. */
  minutes: string
  onPick(): void
  /** The ⓘ: only for a treatment with a description. */
  info?: { label: string; onOpen(): void }
}

export function TreatmentTile({ name, kind, price, minutes, onPick, info }: Props) {
  const factsId = useId()
  return (
    <div className="relative flex min-h-[7.25rem] flex-col rounded-xl border border-beige-300 bg-white p-3 transition-colors focus-within:border-gold-600 hover:border-gold-600">
      {kind && <p className="mb-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-gold-800">{kind}</p>}
      <button
        type="button"
        onClick={onPick}
        aria-describedby={factsId}
        className="block text-left text-sm font-semibold leading-snug text-dark after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-gold-600"
      >
        <span className="line-clamp-2">{name}</span>
      </button>
      <div id={factsId} className="mt-auto pt-2">
        <p className="text-lg font-bold leading-none text-dark">{price}</p>
        {/* The row keeps its height without a length or an ⓘ, so the prices of a pair line up. */}
        <p className="mt-1.5 flex min-h-5 items-center gap-1 pr-7 text-xs text-warm-gray">
          {minutes && (
            <>
              <Clock aria-hidden className="h-3.5 w-3.5 shrink-0" />
              {minutes}
            </>
          )}
        </p>
      </div>
      {info && (
        <button
          type="button"
          onClick={info.onOpen}
          aria-label={info.label}
          aria-haspopup="dialog"
          title={info.label}
          className="absolute bottom-0 right-0 z-10 grid h-11 w-11 place-items-center rounded-full text-gold-800 transition-colors hover:text-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-600"
        >
          <Info aria-hidden className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
