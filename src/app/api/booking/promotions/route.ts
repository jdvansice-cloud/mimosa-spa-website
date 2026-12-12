import { NextResponse } from 'next/server'
import { FEATURES } from '@/lib/nav'
import { stripPromotionsOrThrow } from '@/lib/home/strip'

// The booking panel's "Promociones" group: the same active promotions as the
// homepage strip, from the same cache (an admin change clears it at once). A
// link-only promotion is not among them (the strip leaves it out).

export async function GET() {
  if (!FEATURES.bookingPanel) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    const list = await stripPromotionsOrThrow()
    return NextResponse.json({
      promotions: list.map((p) => ({
        id: p.id,
        titleEs: p.titleEs,
        titleEn: p.titleEn,
        priceCents: p.priceCents,
        durationMinutes: p.durationMinutes,
        bookableOnline: p.bookableOnline,
        // What the card's ⓘ and "Ver N tratamientos incluidos" show.
        descriptionEs: p.descriptionEs,
        descriptionEn: p.descriptionEn,
        includes: p.includes,
        includedCount: p.serviceIds.length,
        weekdays: p.weekdays,
      })),
    })
  } catch (e) {
    console.error('booking panel promotions not read:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }
}
