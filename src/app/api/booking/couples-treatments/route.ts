import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { FEATURES } from '@/lib/nav'
import { couplesTreatmentIds } from '@/lib/booking/couplesSettings'

// The booking panel's "Para dos" switch: which treatments the owner ticked
// "Disponible en pareja". Empty until the migration has been run.

export async function GET() {
  if (!FEATURES.bookingPanel) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    return NextResponse.json({ ids: await couplesTreatmentIds(supabase) })
  } catch (e) {
    console.error('booking panel couples treatments not read:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'No disponible' }, { status: 503 })
  }
}
