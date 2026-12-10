import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sessionClientId } from '@/lib/portal/ownClient'
import { lastVisitFor } from '@/lib/booking/lastTherapist'
import { BOOKABLE_LOCATION_IDS, getQualifiedStaff } from '@/lib/booking/qualifiedStaff'
import { getVisibleTreatmentById } from '@/lib/treatments'
import { FEATURES } from '@/lib/nav'

// Per visitor: never kept by a cache.
const HEADERS = { 'Cache-Control': 'private, no-store' }
// The page must never show an error for this: every failure answers "nothing to offer".
const nothing = () => NextResponse.json({ again: null }, { headers: HEADERS })

/** "Reservar de nuevo": the treatment of the client's last visit at this spa and, when still qualified, the same therapist. */
export async function GET(request: Request) {
  if (!FEATURES.homeRedesign || !FEATURES.bookingPanel) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const raw = new URL(request.url).searchParams.get('locationId') ?? ''
  const locationId = /^\d+$/.test(raw) ? Number(raw) : null
  if (!locationId || !(BOOKABLE_LOCATION_IDS as readonly number[]).includes(locationId)) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }

  let clientId: number | null = null
  try {
    clientId = await sessionClientId()
    if (!clientId) return nothing()

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    const visit = await lastVisitFor(supabase, clientId, locationId, new Date())
    if (!visit) return nothing()

    const row = await getVisibleTreatmentById(visit.sessionTypeId)
    if (!row || row.price == null || row.duration == null) return nothing()
    const treatment = {
      id: row.mindbody_service_id,
      name: row.service_name,
      durationMinutes: row.duration,
      priceCents: Math.round(row.price * 100),
    }

    let staff: { id: number; name: string } | null = null
    if (visit.staffId != null) {
      try {
        const qualified = await getQualifiedStaff(locationId, [treatment.id])
        const match = qualified.find((s) => s.id === visit.staffId)
        if (match) staff = { id: match.id, name: match.name }
      } catch {
        // The treatment card is still answered, without a therapist.
      }
    }
    return NextResponse.json({ again: { treatment, staff } }, { headers: HEADERS })
  } catch (error) {
    console.error('home again failed:', clientId ?? 'none', error instanceof Error ? error.message : 'unknown')
    return nothing()
  }
}
