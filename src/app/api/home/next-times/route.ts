import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { getScheduleItems, getServices, getStaff } from '@/lib/booking/mindbody'
import { BOOKABLE_LOCATION_IDS, getQualifiedStaff } from '@/lib/booking/qualifiedStaff'
import { PROGRAM_IDS } from '@/lib/booking/constants'
import { checkRateLimit, getClientIdentifier, RATE_LIMIT_STANDARD } from '@/lib/booking/rate-limit'
import { computeNextTimes, HOME_TIMES_TAG, type NextTimesDeps } from '@/lib/home/nextTimes'
import { getStripPromotions, getStripTreatments, HOME_STRIP_TAG } from '@/lib/home/strip'
import { FEATURES } from '@/lib/nav'

// The panel's therapist route refuses more than this many treatments (all staff then).
const MAX_QUALIFIED_IDS = 8

const deps: NextTimesDeps = {
  getStaff: (locationId) => getStaff(locationId),
  getScheduleItems: (p) => getScheduleItems(p),
  getOffered: async (locationId) =>
    (await getServices(locationId))
      .filter((s) => s.ProgramId !== PROGRAM_IDS.ADICIONALES)
      .map((s) => ({ id: s.Id, minutes: s.Duration })),
  getQualifiedIds: async (locationId, ids) => {
    if (new Set(ids).size > MAX_QUALIFIED_IDS) throw new Error('too many treatments')
    return (await getQualifiedStaff(locationId, ids)).map((p) => p.id)
  },
  now: () => new Date(),
}

// One lookup per spa, shared by every visitor for 5 minutes. A throw is never kept.
const readNextTimes = unstable_cache(
  async (locationId: number) => {
    const [treatments, promotions] = await Promise.all([getStripTreatments(), getStripPromotions()])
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
  { revalidate: 300, tags: [HOME_TIMES_TAG, HOME_STRIP_TAG] }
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
    return NextResponse.json(await readNextTimes(locationId))
  } catch (error) {
    console.error('home next-times failed:', locationId, error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }
}
