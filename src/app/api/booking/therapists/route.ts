import { NextResponse } from 'next/server'
import { BOOKABLE_LOCATION_IDS, getQualifiedStaff } from '@/lib/booking/qualifiedStaff'
import { FEATURES } from '@/lib/nav'

const whole = (v: string) => (/^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null)

// Only the booking panel calls it: with the panel off it does not exist.
export async function GET(request: Request) {
  if (!FEATURES.bookingPanel) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const params = new URL(request.url).searchParams
  const locationId = whole(params.get('locationId') ?? '')
  const ids = (params.get('sessionTypeIds') ?? '').split(',').map(v => whole(v.trim()))
  if (!locationId || !(BOOKABLE_LOCATION_IDS as readonly number[]).includes(locationId)) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }
  if (ids.some(id => id === null)) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }
  const unique = [...new Set(ids as number[])]
  if (unique.length === 0 || unique.length > 8) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }

  try {
    const staff = await getQualifiedStaff(locationId, unique)
    return NextResponse.json({ staff })
  } catch (error) {
    console.error('Therapists route failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'No se pudo cargar el equipo' }, { status: 500 })
  }
}
