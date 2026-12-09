import { NextRequest, NextResponse } from 'next/server'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { sessionClientId } from '@/lib/portal/ownClient'
import { internalAuthHeaders } from '@/lib/booking/internalAuth'
import { paymentChoices } from '@/lib/bookingPanel/paymentChoices'
import { SITE_URL } from '@/lib/nav'

export const dynamic = 'force-dynamic'

interface ReserveService { sessionTypeId: number; name?: string; duration?: number }
interface ReserveBody {
  locationId: number
  locationName?: string
  services: ReserveService[]
  staffId?: number
  staffRequested?: boolean
  startDateTime: string
  promotion?: { name: string; serviceIds: number[] }
  giftCode?: string
}

function parseBody(raw: unknown): ReserveBody | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Record<string, unknown>
  if (typeof b.locationId !== 'number') return null
  if (!Array.isArray(b.services) || b.services.length === 0) return null
  if (!b.services.every((s) => s && typeof s === 'object' && typeof (s as ReserveService).sessionTypeId === 'number')) return null
  if (typeof b.startDateTime !== 'string' || b.startDateTime.length < 10) return null
  return b as unknown as ReserveBody
}

/**
 * POST /api/checkout/reserve — book an appointment to be paid at the spa.
 * Applies the checkout rules (a peak day or a switched-off spa payment refuses
 * with 409 and a reason), then books through /api/mindbody/book for the
 * signed-in client, with the site's own credential. The book route's answer
 * and status come back unchanged.
 */
export async function POST(request: NextRequest) {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })
  }
  const body = parseBody(raw)
  if (!body) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })

  let clientId: number | null
  try {
    clientId = await sessionClientId()
  } catch (err) {
    console.error('Reserve: could not read the linked client:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Error al obtener perfil' }, { status: 500 })
  }
  if (clientId === null) {
    return NextResponse.json({ error: 'Se requiere iniciar sesión para reservar', signIn: true }, { status: 401 })
  }

  // Same columns and defaults as GET /api/checkout/config. A settings read that
  // fails must not let a refused booking through: nothing is booked.
  const { data: settings, error: settingsError } = await ordersAdminClient()
    .from('checkout_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle()
  if (settingsError) {
    console.error('Reserve: could not read the checkout settings:', settingsError.message)
    return NextResponse.json({ error: 'No pudimos verificar las opciones de pago. Intenta de nuevo.' }, { status: 500 })
  }

  const choices = paymentChoices({
    checkoutEnabled: !!settings?.checkout_enabled,
    servicesEnabled: settings?.services_enabled === true,
    allowPayAtSpa: settings?.allow_pay_at_spa ?? true,
    peakPrepayRequired: settings?.peak_prepay_required ?? false,
    peakDays: settings?.peak_days ?? [5, 6, 0],
    appointmentDate: body.startDateTime.slice(0, 10),
    isPromotion: !!body.promotion,
  })
  if (!choices.spa) {
    return NextResponse.json(
      { error: 'Esta cita debe pagarse en línea.', reason: choices.reason },
      { status: 409 },
    )
  }

  const origin = SITE_URL || request.nextUrl.origin
  // Name and phone are left out: the book route uses the Mindbody client's own.
  // No globalDiscountPercent: the online discount applies only to paying online.
  const res = await fetch(`${origin}/api/mindbody/book`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...internalAuthHeaders() },
    body: JSON.stringify({
      clientId,
      locationId: body.locationId,
      locationName: body.locationName,
      services: body.services,
      staffId: body.staffId,
      staffRequested: body.staffRequested,
      startDateTime: body.startDateTime,
      giftCode: body.giftCode,
      ...(body.promotion
        ? { promotionName: body.promotion.name, promoServiceIds: body.promotion.serviceIds }
        : {}),
    }),
  })
  const data = await res.json().catch(() => ({ error: 'Respuesta inválida del servidor de reservas' }))
  return NextResponse.json(data, { status: res.status })
}
