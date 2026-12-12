import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { collapseServiceIds, promoHasQuantities } from '@/lib/promotions/quantities'
import { isListedPromotion } from '@/lib/promotions/visibility'
import { isLinkOnlyPromotionTitle } from '@/lib/promotions/linkOnly'

/** One treatment included in a promotion, named as the customer hears it. */
export interface PromoTreatment {
  id: number
  nombre: string
  minutos: number
  /** How many of this treatment the promo includes (1 unless it is for several people). */
  cantidad: number
}

/** "2× Mimosa Relax 60" — quantity prefix only when it's more than one. */
export function formatPromoTreatment(t: Partial<PromoTreatment> & { nombre: string }): string {
  const cantidad = Number(t.cantidad ?? 1)
  return cantidad > 1 ? `${cantidad}× ${t.nombre}` : t.nombre
}

/** A promotion as Camila offers it: Spanish keys, ready to hand to the model. */
export interface PromoSuggestion {
  id: string
  titulo: string
  precio: number
  precio_original: number | null
  minutos: number
  /** The DISTINCT treatment ids, in the promo's own order. */
  servicios: number[]
  /** How many of each treatment, parallel to `servicios` (quantity is repetition in the row). */
  cantidades: number[]
  /** The treatments the promo bundles, in the promo's own order. */
  incluye: PromoTreatment[]
  /**
   * Sum of the included minutes, each treatment counted once (copies are for
   * different people, treated at the same time); falls back to
   * `duration_minutes` when unresolved.
   */
  duracion_total: number
  valido_hasta: string | null
  /**
   * True when the promo includes more than one of the same treatment: it is
   * for more than one person, so Camila quotes it but reception books it.
   */
  solo_recepcion: boolean
}

export const MAX_PROMOS = 4

interface PromotionRow {
  id?: string | number | null
  title_es?: string | null
  title?: string | null
  price?: number | null
  original_price?: number | null
  duration_minutes?: number | null
  mindbody_service_ids?: number[] | null
  valid_until?: string | null
  /** A link-only promotion (absent before 20261212_mailer.sql): never offered. */
  hidden?: boolean | null
}

export function mapPromotion(row: PromotionRow): PromoSuggestion {
  const minutos = Number(row.duration_minutes ?? 0)
  const lines = collapseServiceIds(row.mindbody_service_ids)
  return {
    id: row.id == null ? '' : String(row.id),
    titulo: row.title_es ?? row.title ?? '',
    precio: Number(row.price ?? 0),
    precio_original: row.original_price == null ? null : Number(row.original_price),
    minutos,
    servicios: lines.map(l => l.id),
    cantidades: lines.map(l => l.qty),
    incluye: [],
    duracion_total: minutos,
    valido_hasta: row.valid_until ?? null,
    solo_recepcion: promoHasQuantities(row),
  }
}

/** Optional last resort for ids the CMS does not name: the live Mindbody catalogue. */
export type ServiceNameLookup = () => Promise<Array<{ id: number; name: string; minutes: number }>>

/**
 * Fills `incluye` / `duracion_total` on every promo from `treatment_settings`
 * (one `.in()` query for all promos), falling back to `lookup` for ids the CMS
 * does not carry. Mutates nothing: returns new objects.
 */
export async function resolvePromoTreatments(
  promos: PromoSuggestion[],
  client: SupabaseClient,
  lookup?: ServiceNameLookup,
): Promise<PromoSuggestion[]> {
  const ids = [...new Set(promos.flatMap(p => p.servicios))]
  if (!ids.length) return promos

  const byId = new Map<number, Omit<PromoTreatment, 'cantidad'>>()
  const { data, error } = await client
    .from('treatment_settings')
    .select('mindbody_service_id, service_name, duration')
    .in('mindbody_service_id', ids)
  if (!error) {
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const id = Number(row.mindbody_service_id ?? 0)
      const nombre = String(row.service_name ?? '').trim()
      if (!id || !nombre || byId.has(id)) continue
      byId.set(id, { id, nombre, minutos: Number(row.duration ?? 0) })
    }
  }

  if (lookup && ids.some(id => !byId.has(id))) {
    const services = await lookup().catch(() => [])
    for (const s of services) {
      if (!byId.has(s.id) && ids.includes(s.id)) byId.set(s.id, { id: s.id, nombre: s.name, minutos: Number(s.minutes ?? 0) })
    }
  }

  return promos.map(p => {
    const incluye = p.servicios.flatMap((id, n): PromoTreatment[] => {
      const t = byId.get(id)
      return t ? [{ ...t, cantidad: p.cantidades?.[n] ?? 1 }] : []
    })
    const suma = incluye.reduce((s, t) => s + t.minutos, 0)
    return { ...p, incluye, duracion_total: suma || p.minutos }
  })
}

/**
 * Active promotions for `today` (a Panamá YYYY-MM-DD), newest ordering first.
 * Read-only: unlike /api/promotions this never deactivates expired rows.
 */
export async function loadActivePromotions(
  today: string,
  sb?: SupabaseClient,
  lookup?: ServiceNameLookup,
): Promise<PromoSuggestion[]> {
  const client = sb ?? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  const { data, error } = await client
    .from('promotions')
    .select('*')
    .eq('is_active', true)
    .gte('valid_until', today)
    .order('sort_order', { ascending: true })
  if (error) throw new Error(`loadActivePromotions: ${error.message}`)
  // The first MAX_PROMOS, plus EVERY reception-only promotion: the website
  // sends those customers to WhatsApp as their only way to book, so Camila
  // (and the `book` backstop) must know each one, wherever it sorts. A
  // link-only promotion (hidden) is reached only from an email's link: never
  // offered here, and it takes no place under the cap. Filtered here, not in
  // SQL, so the read works before the column exists.
  const promos = ((data ?? []) as PromotionRow[])
    .filter(isListedPromotion)
    .map(mapPromotion)
    .filter((p, n) => n < MAX_PROMOS || p.solo_recepcion)
  return resolvePromoTreatments(promos, client, lookup)
}

/**
 * Whether the title is a link-only promotion's: reached only from an email's
 * link with its code, so never booked from WhatsApp. false before the mailer's
 * migration. Rejects (never throws) when the promotions cannot be read.
 */
export async function isLinkOnlyPromoTitle(title: string, sb?: SupabaseClient): Promise<boolean> {
  const client = sb ?? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
  return isLinkOnlyPromotionTitle(client, title)
}
