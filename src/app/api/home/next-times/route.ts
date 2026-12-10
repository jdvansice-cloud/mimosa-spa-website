import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { getOnlineBookableServicesForPromotions, getScheduleItems, getStaff } from '@/lib/booking/mindbody'
import { BOOKABLE_LOCATION_IDS, getQualifiedStaff } from '@/lib/booking/qualifiedStaff'
import { PROGRAM_IDS } from '@/lib/booking/constants'
import { checkRateLimit, getClientIdentifier, RATE_LIMIT_STANDARD } from '@/lib/booking/rate-limit'
import { computeNextTimes, HOME_TIMES_TAG, type NextTimesDeps } from '@/lib/home/nextTimes'
import { HOME_STRIP_TAG, stripPromotionsOrThrow, stripTreatmentsOrThrow } from '@/lib/home/strip'
import { TREATMENTS_TAG } from '@/lib/treatments'
import { FEATURES } from '@/lib/nav'

const BUCKET_MS = 5 * 60 * 1000

const deps: NextTimesDeps = {
  getStaff: (locationId) => getStaff(locationId),
  getScheduleItems: (p) => getScheduleItems(p),
  // One read serves both: every online service, add-ons kept, as the panel's
  // promotion reads them (/api/promotions/[id]/with-services), and the spa's
  // treatment list exactly as getServices filters it (no add-ons, a session type).
  getServices: async (locationId) =>
    (await getOnlineBookableServicesForPromotions(locationId)).map((s) => ({
      id: s.Id,
      productId: s.ProductId ?? null,
      minutes: s.Duration,
      offered: s.ProgramId !== PROGRAM_IDS.ADICIONALES && s.HasSessionTypeMatch,
    })),
  getQualifiedIds: async (locationId, ids) => (await getQualifiedStaff(locationId, ids)).map((p) => p.id),
  now: () => new Date(),
}

// One lookup per spa and 5-minute bucket, shared by every visitor. The bucket is
// part of the key, so an answer older than its bucket is never served (Next
// would hand out an expired entry while refreshing it), and a failure in a new
// bucket is a 503. A throw is never kept: the strip lists throw on a read error.
const readNextTimes = unstable_cache(
  async (locationId: number, _bucket: number) => {
    const [treatments, promotions] = await Promise.all([stripTreatmentsOrThrow(), stripPromotionsOrThrow()])
    return computeNextTimes(deps, {
      locationId,
      treatments: treatments.map((t) => ({ id: t.id, minutes: t.durationMinutes })),
      promotions: promotions
        .filter((p) => p.bookableOnline)
        .map((p) => ({
          id: p.id,
          serviceIds: p.serviceIds,
          fallbackMinutes: p.durationMinutes,
          validUntil: p.validUntil,
        })),
    })
  },
  ['home-next-times'],
  { revalidate: 300, tags: [HOME_TIMES_TAG, HOME_STRIP_TAG, TREATMENTS_TAG] }
)

export async function GET(request: Request) {
  if (!FEATURES.homeRedesign || !FEATURES.bookingPanel) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const raw = new URL(request.url).searchParams.get('locationId') ?? ''
  const locationId = /^\d+$/.test(raw) ? Number(raw) : null
  if (locationId === null || !(BOOKABLE_LOCATION_IDS as readonly number[]).includes(locationId)) {
    return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 })
  }
  const rl = checkRateLimit(`home-next-times:${getClientIdentifier(request)}`, RATE_LIMIT_STANDARD)
  if (!rl.success) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  // Rooms-aware times differ per treatment: show none rather than times the panel may refuse.
  if (process.env.ROOMS_AWARE_AVAILABILITY === 'true') {
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }

  try {
    return NextResponse.json(await readNextTimes(locationId, Math.floor(Date.now() / BUCKET_MS)))
  } catch (error) {
    console.error('home next-times failed:', locationId, error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }
}
