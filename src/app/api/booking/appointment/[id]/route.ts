import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { rescheduleTarget, type RescheduleTarget } from '@/lib/booking/rescheduleTarget'
import { sessionClientId } from '@/lib/portal/ownClient'

// The booking panel's reschedule mode asks here for the signed-in client's own
// appointment. Same refusals as /api/mindbody/book gives a replacement.
const REFUSED_STATUS: Record<Extract<RescheduleTarget, { ok: false }>['reason'], number> = {
  not_found: 404,
  not_yours: 403,
  paid: 403,
  started: 409,
}

// GET /api/booking/appointment/[id]
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const appointmentId = /^\d+$/.test(id) ? Number(id) : NaN
  if (!Number.isSafeInteger(appointmentId) || appointmentId <= 0) {
    return NextResponse.json({ error: 'Cita no válida' }, { status: 400 })
  }

  let clientId: number | null
  try {
    clientId = await sessionClientId()
  } catch (err) {
    console.error('Reschedule data: could not read the linked client:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Error al obtener perfil' }, { status: 500 })
  }
  if (clientId === null) return NextResponse.json({ signIn: true }, { status: 401 })

  try {
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const target = await rescheduleTarget(supabase, appointmentId, clientId, new Date())
    if (!target.ok) return NextResponse.json({ reason: target.reason }, { status: REFUSED_STATUS[target.reason] })
    return NextResponse.json({ booking: target.booking })
  } catch (err) {
    console.error('Reschedule data: the appointment could not be read:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos cargar la cita' }, { status: 500 })
  }
}
