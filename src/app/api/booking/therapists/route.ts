import { NextResponse } from 'next/server'
import { getQualifiedStaff } from '@/lib/booking/qualifiedStaff'

const whole = (v: string) => (/^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null)

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const locationId = whole(params.get('locationId') ?? '')
  const ids = (params.get('sessionTypeIds') ?? '').split(',').map(v => whole(v.trim()))
  if (!locationId || ids.length === 0 || ids.length > 20 || ids.some(id => id === null)) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }

  try {
    const staff = await getQualifiedStaff(locationId, ids as number[])
    return NextResponse.json({ staff })
  } catch (error) {
    console.error('Therapists route failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'No se pudo cargar el equipo' }, { status: 500 })
  }
}
