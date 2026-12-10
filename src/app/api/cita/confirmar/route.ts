import { NextRequest, NextResponse } from 'next/server'
import { confirmAppointment } from '@/lib/booking/mindbody'
import { pairIdsFor } from '@/lib/booking/pairLookup'
import { ordersAdminClient } from '@/lib/orders/pipeline'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/cita/confirmar?id=12345
// Confirms an appointment in Mindbody.
// UUID ids are Nura (the new platform) appointments — the approved WhatsApp
// template's URL buttons point at this domain, so we forward those to Nura.
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const appointmentId = searchParams.get('id')

    if (!appointmentId) {
      return NextResponse.redirect(
        new URL('/cita/resultado?status=error&message=ID de cita no proporcionado', request.url)
      )
    }

    if (UUID_RE.test(appointmentId) && process.env.NURA_PLATFORM_URL) {
      return NextResponse.redirect(
        `${process.env.NURA_PLATFORM_URL}/cita/confirmar?id=${appointmentId}`
      )
    }

    const parsedId = parseInt(appointmentId, 10)
    if (isNaN(parsedId) || parsedId <= 0) {
      console.error('Invalid appointment ID received:', appointmentId)
      return NextResponse.redirect(
        new URL('/cita/resultado?status=error&message=ID de cita inválido', request.url)
      )
    }

    const askedId = parsedId

    // A pair the site made (couples): the link acts on both appointments.
    // Any other row, or a failed lookup, keeps the single action.
    let pair: [number, number] | null = null
    try {
      pair = await pairIdsFor(ordersAdminClient(), askedId)
    } catch {
      console.error('Cita link: the pair lookup failed', { appointmentId: askedId })
    }

    let success = await confirmAppointment(askedId)
    if (pair) {
      const other = pair[0] === askedId ? pair[1] : pair[0]
      const otherDone = await confirmAppointment(other)
      success = success && otherDone
    }

    if (!success) {
      return NextResponse.redirect(
        new URL('/cita/resultado?status=error&message=No se pudo confirmar la cita', request.url)
      )
    }

    return NextResponse.redirect(
      new URL('/cita/resultado?status=confirmada', request.url)
    )

  } catch (error) {
    console.error('Error confirming appointment:', error)
    return NextResponse.redirect(
      new URL('/cita/resultado?status=error&message=Error al procesar la solicitud', request.url)
    )
  }
}
