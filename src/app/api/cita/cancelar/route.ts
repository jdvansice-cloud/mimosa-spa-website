import { NextRequest, NextResponse } from 'next/server'
import { removeAppointment } from '@/lib/booking/mindbody'
import { actOnSiteBooking } from '@/lib/booking/pairLookup'
import { ordersAdminClient } from '@/lib/orders/pipeline'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET /api/cita/cancelar?id=12345
// Cancels an appointment in Mindbody.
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
        `${process.env.NURA_PLATFORM_URL}/cita/cancelar?id=${appointmentId}`
      )
    }

    const askedId = parseInt(appointmentId)

    // A site booking: the link acts on every appointment of it (see actOnSiteBooking).
    const success = await actOnSiteBooking(ordersAdminClient(), askedId, removeAppointment)

    if (!success) {
      return NextResponse.redirect(
        new URL('/cita/resultado?status=error&message=No se pudo cancelar la cita', request.url)
      )
    }

    return NextResponse.redirect(
      new URL('/cita/resultado?status=cancelada', request.url)
    )

  } catch (error) {
    console.error('Error cancelling appointment:', error)
    return NextResponse.redirect(
      new URL('/cita/resultado?status=error&message=Error al procesar la solicitud', request.url)
    )
  }
}
