import { NextRequest, NextResponse } from 'next/server'
import { ordersAdminClient } from '@/lib/orders/pipeline'
import { sessionClientId } from '@/lib/portal/ownClient'
import { internalAuthHeaders } from '@/lib/booking/internalAuth'
import { paymentChoices } from '@/lib/bookingPanel/paymentChoices'
import { isPromoBookableOnline } from '@/lib/promotions/quantities'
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
  promotion?: { id: string }
  giftCode?: string
}

function parseBody(raw: unknown): ReserveBody | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Record<string, unknown>
  if (typeof b.locationId !== 'number') return null
  if (!Array.isArray(b.services) || b.services.length === 0) return null
  if (!b.services.every((s) => s && typeof s === 'object' && typeof (s as ReserveService).sessionTypeId === 'number')) return null
  if (typeof b.startDateTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(b.startDateTime)) return null
  if (b.promotion !== undefined && !(b.promotion && typeof (b.promotion as { id?: unknown }).id === 'string')) return null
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

  // A promotion is loaded here, never taken on the caller's word: it skips the
  // peak rule, so a claimed one must be real, current, bookable online and
  // fully present among the requested services.
  let promotionName: string | undefined
  let promoServiceIds: number[] | undefined
  if (body.promotion) {
    const { data: promo, error: promoError } = await ordersAdminClient()
      .from('promotions')
      .select('*')
      .eq('id', body.promotion.id)
      .eq('is_active', true)
      .maybeSingle()
    if (promoError) {
      console.error('Reserve: could not read the promotion:', promoError.message)
      return NextResponse.json({ error: 'No pudimos verificar la promoción. Intenta de nuevo.' }, { status: 500 })
    }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' })
    const ids = ((promo?.mindbody_service_ids ?? []) as unknown[]).map(Number)
    const requested = new Set(body.services.map((s) => s.sessionTypeId))
    const valid =
      !!promo &&
      !(promo.valid_until && promo.valid_until < today) &&
      !(promo.valid_from && promo.valid_from > today) &&
      isPromoBookableOnline(promo) &&
      ids.length > 0 &&
      ids.every((id) => Number.isFinite(id) && requested.has(id))
    if (!valid) return NextResponse.json({ error: 'promotion_invalid' }, { status: 400 })
    promotionName = promo.title_es
    promoServiceIds = ids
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
    isPromotion: !!promotionName,
  })
  if (!choices.spa) {
    return NextResponse.json(
      { error: 'Esta cita debe pagarse en línea.', reason: choices.reason },
      { status: 409 },
    )
  }

    // Name and phone are left out: the book route uses the Mindbody client's own.
  // No globalDiscountPercent: the online discount applies only to paying online.
  let res: Response
  try {
    res = await fetch(`${SITE_URL}/api/mindbody/book`, {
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
        ...(promotionName ? { promotionName, promoServiceIds } : {}),
      }),
    })
  } catch (err) {
    console.error('Reserve: the booking route could not be reached:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'No pudimos completar la reserva. Intenta de nuevo.' }, { status: 502 })
  }
  const data = await res.json().catch(() => ({ error: 'Respuesta inválida del servidor de reservas' }))
  return NextResponse.json(data, { status: res.status })
}
