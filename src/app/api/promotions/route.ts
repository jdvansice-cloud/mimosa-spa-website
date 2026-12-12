import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/auth/require-admin'
import { panamaToday } from '@/lib/giftshop/treatmentOptions'
import { HOME_STRIP_TAG } from '@/lib/home/strip'
import { HOME_TIMES_TAG } from '@/lib/home/nextTimes'
import { isListedPromotion, parsePromotionVisibility } from '@/lib/promotions/visibility'

// Lazy-initialized Supabase client to avoid build-time errors
let supabaseAdmin: SupabaseClient | null = null

function getSupabaseAdmin() {
  if (!supabaseAdmin) {
    supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return supabaseAdmin
}

// A promotion change reaches the homepage strip and its times at once.
function dropHomeCaches() {
  revalidateTag(HOME_STRIP_TAG, { expire: 0 })
  revalidateTag(HOME_TIMES_TAG, { expire: 0 })
}

// GET /api/promotions - Fetch all promotions
// Query params:
//   active=false - Include inactive/expired promotions, and link-only ones (the admin's full list: admins only)
//   id=<uuid> - Fetch a single promotion by ID (a link-only one too)
// The site's lists (active only) never show a link-only promotion (`hidden`):
// it is reached only by its id, from an email's link.
export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabaseAdmin()
    const { searchParams } = new URL(request.url)
    const activeOnly = searchParams.get('active') !== 'false'
    const promotionId = searchParams.get('id')

    // Fetch single promotion by ID
    if (promotionId) {
      const { data, error } = await supabase
        .from('promotions')
        .select('*')
        .eq('id', promotionId)
        .single()

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }

      return NextResponse.json({ data })
    }

    // The full list shows link-only promotions (their ids open them at their
    // price), so it is the admin page's alone.
    if (!activeOnly) {
      const denied = await requireAdmin()
      if (denied) return denied
    }

    // Auto-deactivate expired promotions
    // Panama's date, not UTC's: a promotion lasts until the end of its last day there.
    const today = panamaToday()
    await supabase
      .from('promotions')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('is_active', true)
      .lt('valid_until', today)

    // Fetch all promotions
    let query = supabase
      .from('promotions')
      .select('*')
      .order('sort_order', { ascending: true })

    if (activeOnly) {
      query = query
        .eq('is_active', true)
        .gte('valid_until', today)
    }

    const { data, error } = await query

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Filtered here, not in SQL: before 20261212_mailer.sql there is no such
    // column (select('*') then reads rows without it, all listed).
    return NextResponse.json({ data: activeOnly ? (data ?? []).filter(isListedPromotion) : data })
  } catch (err) {
    console.error('GET /api/promotions error:', err)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// POST /api/promotions - Create new promotion
export async function POST(request: NextRequest) {
  try {
    const denied = await requireAdmin()
    if (denied) return denied

    const supabase = getSupabaseAdmin()
    const body = await request.json()

    // Ensure mindbody_service_ids is an array of integers
    if (body.mindbody_service_ids) {
      body.mindbody_service_ids = body.mindbody_service_ids.map((id: string | number) =>
        typeof id === 'string' ? parseInt(id, 10) : id
      ).filter((id: number) => !isNaN(id))
    }

    // Link-only and allowed days: written only when sent (the page sends them
    // only when set), so an ordinary save works before the migration.
    const visibility = parsePromotionVisibility(body)
    if (!visibility.ok) return NextResponse.json({ error: visibility.error }, { status: 400 })
    Object.assign(body, visibility.fields)

    const { data, error } = await supabase
      .from('promotions')
      .insert([body])
      .select()
      .single()

    if (error) {
      console.error('POST /api/promotions error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    dropHomeCaches()
    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    console.error('POST /api/promotions error:', err)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// PUT /api/promotions - Update existing promotion
export async function PUT(request: NextRequest) {
  try {
    const denied = await requireAdmin()
    if (denied) return denied

    const supabase = getSupabaseAdmin()
    const body = await request.json()
    const { id, ...updateData } = body

    if (!id) {
      return NextResponse.json({ error: 'Promotion ID is required' }, { status: 400 })
    }

    // Ensure mindbody_service_ids is an array of integers
    if (updateData.mindbody_service_ids) {
      updateData.mindbody_service_ids = updateData.mindbody_service_ids.map((serviceId: string | number) =>
        typeof serviceId === 'string' ? parseInt(serviceId, 10) : serviceId
      ).filter((serviceId: number) => !isNaN(serviceId))
    }

    // Link-only and allowed days, as POST.
    const visibility = parsePromotionVisibility(updateData)
    if (!visibility.ok) return NextResponse.json({ error: visibility.error }, { status: 400 })
    Object.assign(updateData, visibility.fields)

    // Set updated_at
    updateData.updated_at = new Date().toISOString()

    const { data, error } = await supabase
      .from('promotions')
      .update(updateData)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      console.error('PUT /api/promotions error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    dropHomeCaches()
    return NextResponse.json({ data })
  } catch (err) {
    console.error('PUT /api/promotions error:', err)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

// DELETE /api/promotions - Delete promotion
export async function DELETE(request: NextRequest) {
  try {
    const denied = await requireAdmin()
    if (denied) return denied

    const supabase = getSupabaseAdmin()
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Promotion ID is required' }, { status: 400 })
    }

    const { error } = await supabase
      .from('promotions')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('DELETE /api/promotions error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    dropHomeCaches()
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('DELETE /api/promotions error:', err)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
