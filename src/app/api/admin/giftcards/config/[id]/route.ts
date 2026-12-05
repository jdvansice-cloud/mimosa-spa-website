import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { getGiftCardAdminContext } from '@/lib/giftcards/auth'
import { maxSerialNumber } from '@/lib/giftcards/privilege'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

interface UpdatePayload {
  mindbody_location_id?: number
  location_name?: string
  prefix?: string
  serial_length?: number
  is_active?: boolean
  /** Privilege series. '' or null switches Privilege off for the location. */
  privilege_prefix?: string | null
  privilege_serial_length?: number
  privilege_next_sequence_value?: number
  /** Who is told when a card waits at this spa. '' or null clears it. Full admins only. */
  pickup_notify_email?: string | null
}

const PREFIX_RE = /^[A-Z0-9]{1,8}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params

  // Location-restricted admins can only edit their own row, and only its
  // prefix / length / name — not the active flag or the Mindbody location id.
  if (ctx.locationConfigId && ctx.locationConfigId !== id) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  let body: UpdatePayload
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const update: Record<string, unknown> = {}

  if (body.mindbody_location_id !== undefined) {
    if (ctx.locationConfigId) {
      return NextResponse.json({ error: 'Forbidden — cannot change Mindbody location' }, { status: 403 })
    }
    if (!Number.isInteger(body.mindbody_location_id) || body.mindbody_location_id <= 0) {
      return NextResponse.json({ error: 'mindbody_location_id must be a positive int' }, { status: 400 })
    }
    update.mindbody_location_id = body.mindbody_location_id
  }
  if (body.location_name !== undefined) {
    if (!body.location_name.trim()) {
      return NextResponse.json({ error: 'location_name cannot be empty' }, { status: 400 })
    }
    update.location_name = body.location_name.trim()
  }
  if (body.prefix !== undefined) {
    if (!/^[A-Z0-9]{1,8}$/.test(body.prefix)) {
      return NextResponse.json({ error: 'prefix must be 1–8 uppercase letters/digits' }, { status: 400 })
    }
    update.prefix = body.prefix
  }
  if (body.serial_length !== undefined) {
    if (!Number.isInteger(body.serial_length) || body.serial_length < 4 || body.serial_length > 12) {
      return NextResponse.json({ error: 'serial_length must be 4–12' }, { status: 400 })
    }
    update.serial_length = body.serial_length
  }
  if (body.is_active !== undefined) {
    if (ctx.locationConfigId) {
      return NextResponse.json({ error: 'Forbidden — cannot change active flag' }, { status: 403 })
    }
    update.is_active = !!body.is_active
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  // --- Pick-up notice address (full admins only) ---
  // Rejected before anything is written. While the column does not exist yet
  // (migration pending) the whole request answers a clear error: this field
  // travels alone from the page, and saving the rest would hide the failure.
  if (body.pickup_notify_email !== undefined) {
    if (ctx.locationConfigId) {
      return NextResponse.json({ error: 'Forbidden — solo administración cambia el correo de entrega en el spa' }, { status: 403 })
    }
    const raw = typeof body.pickup_notify_email === 'string' ? body.pickup_notify_email.trim().toLowerCase() : ''
    if (body.pickup_notify_email !== null && typeof body.pickup_notify_email !== 'string') {
      return NextResponse.json({ error: 'El correo no es válido.' }, { status: 400 })
    }
    if (raw && (raw.length > 160 || !EMAIL_RE.test(raw))) {
      return NextResponse.json({ error: 'El correo no es válido.' }, { status: 400 })
    }
    const { data: cfgRow, error: cfgError } = await supabase
      .from('gift_card_serial_config').select('*').eq('id', id).maybeSingle()
    if (cfgError) return NextResponse.json({ error: cfgError.message }, { status: 500 })
    if (cfgRow && !('pickup_notify_email' in cfgRow)) {
      return NextResponse.json(
        { error: 'Falta aplicar la migración de entrega en el spa en Supabase (columna pickup_notify_email). No se guardó ningún cambio.' },
        { status: 409 },
      )
    }
    update.pickup_notify_email = raw || null
  }

  // --- Privilege series (super admin only: it numbers high-value cards) ---
  const touchesPrivilege =
    body.privilege_prefix !== undefined ||
    body.privilege_serial_length !== undefined ||
    body.privilege_next_sequence_value !== undefined
  if (touchesPrivilege && ctx.locationConfigId) {
    return NextResponse.json({ error: 'Forbidden — solo administración gestiona la serie Privilege' }, { status: 403 })
  }

  // Both series share one namespace: gift_cards.serial is unique, so a
  // regular prefix equal to another row's Privilege prefix (or vice versa)
  // would eventually mint the same serial twice.
  if (body.prefix !== undefined || body.privilege_prefix) {
    const { data: all, error: allError } = await supabase
      .from('gift_card_serial_config')
      .select('*')
    if (allError) return NextResponse.json({ error: allError.message }, { status: 500 })
    const rows = (all ?? []) as Array<{ id: string; prefix: string; privilege_prefix?: string | null; location_name: string }>
    const current = rows.find(r => r.id === id)
    const nextPrefix = body.prefix ?? current?.prefix
    const nextPrivilege = body.privilege_prefix !== undefined
      ? (body.privilege_prefix || null)
      : (current?.privilege_prefix ?? null)
    if (nextPrivilege && nextPrivilege === nextPrefix) {
      return NextResponse.json({ error: 'El prefijo Privilege debe ser distinto del prefijo regular' }, { status: 400 })
    }
    for (const r of rows) {
      if (r.id === id) continue
      const taken = [r.prefix, r.privilege_prefix].filter(Boolean)
      if (body.prefix !== undefined && taken.includes(body.prefix)) {
        return NextResponse.json({ error: `El prefijo ${body.prefix} ya lo usa ${r.location_name}` }, { status: 409 })
      }
      if (nextPrivilege && body.privilege_prefix !== undefined && taken.includes(nextPrivilege)) {
        return NextResponse.json({ error: `El prefijo ${nextPrivilege} ya lo usa ${r.location_name}` }, { status: 409 })
      }
    }
  }

  if (body.privilege_prefix !== undefined) {
    const p = body.privilege_prefix || null
    if (p !== null && !PREFIX_RE.test(p)) {
      return NextResponse.json({ error: 'privilege_prefix must be 1–8 uppercase letters/digits' }, { status: 400 })
    }
    update.privilege_prefix = p
  }
  if (body.privilege_serial_length !== undefined) {
    if (!Number.isInteger(body.privilege_serial_length) || body.privilege_serial_length < 4 || body.privilege_serial_length > 12) {
      return NextResponse.json({ error: 'privilege_serial_length must be 4–12' }, { status: 400 })
    }
    update.privilege_serial_length = body.privilege_serial_length
  }
  if (body.privilege_next_sequence_value !== undefined) {
    const next = body.privilege_next_sequence_value
    if (!Number.isInteger(next) || next < 1) {
      return NextResponse.json({ error: 'El próximo número debe ser un entero mayor que 0' }, { status: 400 })
    }
    // Never rewind onto numbers already printed on a card.
    const { data: cfgRow } = await supabase
      .from('gift_card_serial_config').select('*').eq('id', id).maybeSingle()
    const prefix = (update.privilege_prefix as string | null | undefined) ??
      (cfgRow as { privilege_prefix?: string | null } | null)?.privilege_prefix ?? null
    if (prefix) {
      const { data: issued, error: issuedError } = await supabase
        .from('gift_cards').select('serial').like('serial', `${prefix}%`)
      if (issuedError) return NextResponse.json({ error: issuedError.message }, { status: 500 })
      const used = maxSerialNumber((issued ?? []).map(r => r.serial as string), prefix)
      if (next <= used) {
        return NextResponse.json(
          { error: `Ya existe una tarjeta ${prefix} con el número ${used}; el próximo debe ser ${used + 1} o mayor.` },
          { status: 409 },
        )
      }
    }
    update.privilege_next_sequence_value = next
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'nothing to update' }, { status: 400 })
  }

  update.updated_at = new Date().toISOString()

  const { data, error } = await supabase
    .from('gift_card_serial_config')
    .update(update)
    .eq('id', id)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ data })
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getGiftCardAdminContext()
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (ctx.locationConfigId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id } = await params
  const supabase = createClient(supabaseUrl, supabaseServiceKey)

  // Block delete if any gift cards reference this config.
  const { count, error: countError } = await supabase
    .from('gift_cards')
    .select('id', { count: 'exact', head: true })
    .eq('gift_card_serial_config_id', id)

  if (countError) return NextResponse.json({ error: countError.message }, { status: 500 })
  if ((count ?? 0) > 0) {
    return NextResponse.json(
      { error: 'Cannot delete: gift cards already issued for this location. Deactivate instead.' },
      { status: 409 }
    )
  }

  const { error } = await supabase
    .from('gift_card_serial_config')
    .delete()
    .eq('id', id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
