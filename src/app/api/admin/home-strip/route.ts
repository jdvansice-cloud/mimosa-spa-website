import { NextRequest, NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/auth/require-admin'
import { HOME_STRIP_TAG } from '@/lib/home/strip'
import { HOME_TIMES_TAG } from '@/lib/home/nextTimes'
import { TREATMENTS_TAG } from '@/lib/treatments'
import { HOME_STRIP_MIGRATION_MISSING, parseHomePicks } from '@/lib/home/homePicks'

// `expire: 0`: the next visit waits for the saved picks; 'max' would show the old strip once more.
const refreshHome = () => {
  for (const tag of [HOME_STRIP_TAG, HOME_TIMES_TAG, TREATMENTS_TAG]) revalidateTag(tag, { expire: 0 })
}

let supabaseAdmin: SupabaseClient | null = null
function getSupabaseAdmin() {
  if (!supabaseAdmin) {
    supabaseAdmin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  }
  return supabaseAdmin
}

interface Row {
  mindbody_service_id: number
  service_name: string
  category: string | null
  duration: number | null
  price: number | null
  home_rank: number | null
  home_image_url: string | null
}

// GET: the visible treatments to pick from, and the current picks in rank order.
export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied

  const { data, error } = await getSupabaseAdmin()
    .from('treatment_settings')
    .select('mindbody_service_id, service_name, category, duration, price, home_rank, home_image_url')
    .eq('is_visible', true)

  if (error) {
    if (HOME_STRIP_MIGRATION_MISSING.test(error.message)) {
      return NextResponse.json({ error: 'Falta correr la migración 20261209_home_strip.sql' }, { status: 503 })
    }
    console.error('home strip admin read failed:', error.message)
    return NextResponse.json({ error: 'No se pudo cargar' }, { status: 500 })
  }

  const rows = (data ?? []) as Row[]
  const treatments = rows
    .map(r => ({
      id: r.mindbody_service_id,
      name: r.service_name,
      category: r.category ?? '',
      durationMinutes: r.duration ?? 0,
      priceCents: Math.round((r.price ?? 0) * 100),
    }))
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
  const picks = rows
    .filter(r => r.home_rank !== null)
    .sort((a, b) => a.home_rank! - b.home_rank!)
    .map(r => ({ id: r.mindbody_service_id, name: r.service_name, imageUrl: r.home_image_url }))

  return NextResponse.json({ picks, treatments })
}

// PUT: replace the picks. Validates everything first, then writes.
export async function PUT(request: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Solicitud no válida' }, { status: 400 })
  }
  const parsed = parseHomePicks(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { picks } = parsed
  const db = getSupabaseAdmin()

  if (picks.length > 0) {
    const ids = picks.map(p => p.id)
    const { data, error } = await db
      .from('treatment_settings')
      .select('mindbody_service_id')
      .eq('is_visible', true)
      .in('mindbody_service_id', ids)
    if (error) {
      console.error('home strip admin check failed:', error.message)
      return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
    }
    const visible = new Set((data ?? []).map((r: { mindbody_service_id: number }) => r.mindbody_service_id))
    if (ids.some(id => !visible.has(id))) {
      return NextResponse.json({ error: 'Hay tratamientos que no están visibles' }, { status: 400 })
    }
  }

  // Clear every held rank first: writing the new order in place would hit the
  // unique index (B to 1 while A still holds 1).
  const cleared = await db
    .from('treatment_settings')
    .update({ home_rank: null, home_image_url: null })
    .not('home_rank', 'is', null)
  if (cleared.error) {
    console.error('home strip admin clear failed:', cleared.error.message)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }

  for (const [i, pick] of picks.entries()) {
    const { error } = await db
      .from('treatment_settings')
      .update({ home_rank: i + 1, home_image_url: pick.imageUrl })
      .eq('mindbody_service_id', pick.id)
    if (error) {
      console.error('home strip admin write failed:', error.message)
      refreshHome()
      return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
    }
  }

  refreshHome()
  return NextResponse.json({ ok: true })
}
