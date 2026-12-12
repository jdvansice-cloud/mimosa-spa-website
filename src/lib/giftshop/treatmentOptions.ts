/**
 * What a buyer can put on a treatment gift card today: the spa's treatment list
 * and its current promotions, turned into the options the shop shows and the
 * checkout prices from. The rules are pure (`toTreatmentCardOptions`); only
 * `loadTreatmentCardOptions` reads the database, with the client it is given.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { PROGRAM_IDS } from '@/lib/booking/constants'
import { promotionGiftableToday, type PromotionOption, type TreatmentCardOptions, type TreatmentGroup, type TreatmentOption } from './treatmentCard'
import { isListedPromotion } from '@/lib/promotions/visibility'
import { isMissingColumn } from './missingColumn'

export interface TreatmentSettingsRow {
  mindbody_service_id: number
  service_name: string
  program_id: number | null
  price: number | string | null
  duration: number | null
  is_visible: boolean
  sort_order: number | null
}

export interface PromotionRow {
  id: string
  title_es: string
  title_en: string | null
  services: string[] | null
  price: number | string | null
  valid_from: string
  valid_until: string
  is_active: boolean
  sort_order: number | null
  /** A link-only promotion: never offered on a card. Absent before 20261212_mailer.sql has been run. */
  hidden?: boolean
}

/** Today's date (YYYY-MM-DD) in Panama, so a promotion lasts until the end of its last day there. */
export function panamaToday(now: Date = new Date()): string {
  // en-CA writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(now)
}

const toCents = (price: number | string | null): number => Math.round(Number(price ?? 0) * 100)

function groupOf(programId: number | null): TreatmentGroup {
  if (programId === PROGRAM_IDS.ADICIONALES || programId === PROGRAM_IDS.ADICIONALES_EN_CABINA) return 'addon'
  if (programId === PROGRAM_IDS.TRATAMIENTOS_FACIALES) return 'facial'
  return 'body'
}

export function toTreatmentCardOptions(
  rows: TreatmentSettingsRow[],
  promos: PromotionRow[],
  todayIso: string
): TreatmentCardOptions {
  const treatments: TreatmentOption[] = []
  const seen = new Set<string>()
  const sorted = [...rows].sort(
    (a, b) =>
      (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
      a.service_name.localeCompare(b.service_name) ||
      // Same name (the same treatment at both spas): the lowest id is kept, whatever the row order.
      a.mindbody_service_id - b.mindbody_service_id
  )
  for (const r of sorted) {
    const priceCents = toCents(r.price)
    if (priceCents <= 0) continue
    const group = groupOf(r.program_id)
    // Add-ons are hidden from the public menu but can still be gifted.
    if (!r.is_visible && group !== 'addon') continue
    if (seen.has(r.service_name)) continue
    seen.add(r.service_name)
    treatments.push({ id: r.mindbody_service_id, name: r.service_name, priceCents, durationMinutes: r.duration, group })
  }

  const promotions: PromotionOption[] = [...promos]
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .filter((p) => isListedPromotion(p) && promotionGiftableToday(p, todayIso))
    .map((p) => ({ id: p.id, titleEs: p.title_es, titleEn: p.title_en, services: p.services ?? [], priceCents: toCents(p.price) }))

  return { treatments, promotions }
}

const PROMO_COLUMNS = 'id, title_es, title_en, services, price, valid_from, valid_until, is_active, sort_order'

/**
 * The promotions with `hidden` (20261212_mailer.sql). Until that migration has
 * been run the read is answered "no such column" and asked again without it:
 * every promotion is then offered, as before.
 */
async function readPromotions(supabase: SupabaseClient) {
  const first = await supabase.from('promotions').select(`${PROMO_COLUMNS}, hidden`)
  return isMissingColumn(first.error) ? await supabase.from('promotions').select(PROMO_COLUMNS) : first
}

/** Reads the treatment list and the promotions. A read error throws; the caller decides what to answer. */
export async function loadTreatmentCardOptions(supabase: SupabaseClient, todayIso: string): Promise<TreatmentCardOptions> {
  const [treatmentsRes, promosRes] = await Promise.all([
    supabase
      .from('treatment_settings')
      .select('mindbody_service_id, service_name, program_id, price, duration, is_visible, sort_order'),
    readPromotions(supabase),
  ])
  if (treatmentsRes.error) throw new Error(treatmentsRes.error.message)
  if (promosRes.error) throw new Error(promosRes.error.message)
  return toTreatmentCardOptions(
    (treatmentsRes.data ?? []) as TreatmentSettingsRow[],
    (promosRes.data ?? []) as PromotionRow[],
    todayIso
  )
}

/** Treatment cards are on once the owner has filled in the Mindbody card they are sold as. */
export function treatmentCardsEnabled(
  settings: { treatments_mindbody_giftcard_id?: number | null } | null | undefined
): boolean {
  const id = settings?.treatments_mindbody_giftcard_id
  return typeof id === 'number' && Number.isInteger(id) && id > 0
}

export type TreatmentsCardRead = { ok: true; cardId: number | null } | { ok: false; error: string }

/**
 * The Mindbody card treatment gift cards are sold as, read now from the shop
 * settings. Checkout and the Mindbody registration both ask this, never the
 * cached settings: that copy can be ten minutes old, and getShopSettings
 * answers with the defaults (no card) for a call whose read failed, so it could
 * refuse a sale the owner has switched on, or skip a card that was just paid
 * for. Here a failed read is said out loud ({ ok: false }) and the caller
 * refuses or retries. select('*') reads the row whether or not the migration
 * has added the column yet.
 */
export async function readTreatmentsCardId(supabase: SupabaseClient): Promise<TreatmentsCardRead> {
  try {
    const { data, error } = await supabase.from('gc_shop_settings').select('*').eq('id', 1).maybeSingle()
    if (error) return { ok: false, error: error.message }
    const row = data as { treatments_mindbody_giftcard_id?: number | null } | null
    return { ok: true, cardId: treatmentCardsEnabled(row) ? (row!.treatments_mindbody_giftcard_id as number) : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
