import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { rescheduleTarget, type RescheduleTarget } from '@/lib/booking/rescheduleTarget'
import { sessionClientId } from '@/lib/portal/ownClient'
import { FEATURES } from '@/lib/nav'

// The booking panel's reschedule mode asks here for the signed-in client's own
// appointment (only the panel calls it). Same refusals as /api/mindbody/book
// gives a replacement, plus `multi_visit`: several separate appointments (a
// day the sync cron grouped, or a couples visit) that the panel would rebook as
// one, so they are changed over WhatsApp. Decided here from the booking row;
// its confirmation number never reaches the browser.
const REFUSED_STATUS: Record<Extract<RescheduleTarget, { ok: false }>['reason'] | 'multi_visit', number> = {
  not_found: 404,
  not_yours: 403,
  paid: 403,
  started: 409,
  multi_visit: 409,
}

// GET /api/booking/appointment/[id] (with the panel off it does not exist)
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!FEATURES.bookingPanel) return NextResponse.json({ error: 'Not found' }, { status: 404 })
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
    if (target.multiVisit) return NextResponse.json({ reason: 'multi_visit' }, { status: REFUSED_STATUS.multi_visit })
    return NextResponse.json({ booking: target.booking })
  } catch (err) {
    console.error('Reschedule data: the appointment could not be read:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos cargar la cita' }, { status: 500 })
  }
}
