import { NextResponse } from 'next/server'
import { FEATURES } from '@/lib/nav'
import { topPickIdsOrThrow } from '@/lib/treatments'

// The booking panel's "Nuestras recomendaciones": the ids of the treatments
// starred as recommended in the admin, from the menu's cache (an admin save
// clears it at once). The panel shows the ones the spa's own list has.

export async function GET() {
  if (!FEATURES.bookingPanel) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    return NextResponse.json({ ids: await topPickIdsOrThrow() })
  } catch (e) {
    console.error('booking panel recommendations not read:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }
}
