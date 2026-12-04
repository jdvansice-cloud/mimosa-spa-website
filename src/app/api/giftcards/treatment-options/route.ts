import { NextResponse } from 'next/server'
import { getShopSettings, giftshopAdminClient } from '@/lib/giftshop/data'
import { loadTreatmentCardOptions, panamaToday, treatmentCardsEnabled } from '@/lib/giftshop/treatmentOptions'

// Public: the treatments and promotions that can be put on a treatment gift
// card today. Nothing is read from the database until the owner has filled in
// the Mindbody card these are sold as.
export async function GET() {
  const settings = await getShopSettings()
  if (!treatmentCardsEnabled(settings)) {
    return NextResponse.json({ enabled: false, treatments: [], promotions: [] })
  }
  try {
    const options = await loadTreatmentCardOptions(giftshopAdminClient(), panamaToday())
    return NextResponse.json({ enabled: true, ...options })
  } catch (err) {
    console.error('GET /api/giftcards/treatment-options error:', err)
    return NextResponse.json({ error: 'Could not load the treatments' }, { status: 503 })
  }
}
