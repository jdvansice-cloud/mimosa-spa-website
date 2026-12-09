import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sessionClientId } from '@/lib/portal/ownClient'
import { lastTherapistFor } from '@/lib/booking/lastTherapist'

// The panel must never show an error for this: every failure answers "nobody".
const nobody = () => NextResponse.json({ staff: null })

export async function GET(request: Request) {
  try {
    const raw = new URL(request.url).searchParams.get('locationId') ?? ''
    const locationId = /^\d+$/.test(raw) ? Number(raw) : null
    if (!locationId) return nobody()

    const clientId = await sessionClientId()
    if (!clientId) return nobody()

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
    const staff = await lastTherapistFor(supabase, clientId, locationId, new Date())
    return NextResponse.json({ staff })
  } catch (error) {
    console.error('Last therapist failed:', error instanceof Error ? error.message : 'unknown')
    return nobody()
  }
}
