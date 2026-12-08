import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'
import { pickupBranchesFor } from './pickupBranches'
import { senderNameAvailable } from './senderName'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

export const GIFTSHOP_TAG = 'giftshop'

export function giftshopAdminClient() {
  return createClient(supabaseUrl, supabaseServiceKey)
}

export interface GcShopSettings {
  shop_enabled: boolean
  /** gift_card_serial_config used for online cards; null = legacy MW- series. */
  serial_config_id: string | null
  hero_banner_es: string | null
  hero_banner_en: string | null
  occasion_slug: string | null
  default_mindbody_location_id: number
  whatsapp_delivery_enabled: boolean
  notify_email: string | null
  /** Mindbody open-value card treatment gift cards are sold as; empty = feature off. Absent until the migration runs. */
  treatments_mindbody_giftcard_id?: number | null
  /** Spas where a physical card can be picked up; empty = pick-up is off (or its migration is not applied yet). */
  pickupBranches: { id: string; name: string }[]
  /** The shop can ask "De parte de"; false until its migration is run (or when that cannot be checked). */
  senderNameEnabled: boolean
}

export interface GcCatalogItem {
  id: string
  kind: 'monetary' | 'experience'
  name_es: string
  name_en: string
  description_es: string | null
  description_en: string | null
  amount_cents: number
  /** Price charged when set; amount_cents stays the face value. */
  sale_amount_cents: number | null
  treatment_names: string[]
  image_url: string | null
  default_design_slug: string
  mindbody_giftcard_id: number | null
  mindbody_layout_id: number | null
  badge_es: string | null
  badge_en: string | null
  sort_order: number
  is_active: boolean
  /** Page that offers the item; absent until migration 20261202 is applied (= 'giftcards'). */
  sold_on?: 'giftcards' | 'privilege' | null
}

const DEFAULT_SHOP_SETTINGS: GcShopSettings = {
  shop_enabled: false,
  serial_config_id: null,
  hero_banner_es: null,
  hero_banner_en: null,
  occasion_slug: null,
  default_mindbody_location_id: 1,
  whatsapp_delivery_enabled: false,
  notify_email: null,
  treatments_mindbody_giftcard_id: null,
  pickupBranches: [],
  senderNameEnabled: false,
}

// The two cached readers below THROW when the database did not answer. Next's
// data cache keeps whatever a reader returns, so a fallback returned from inside
// one would be handed to every purchase for the next ten minutes (no serial
// series, no staff notice, location 1). A reader that throws leaves nothing in
// the cache: the exported function applies the fallback outside it, for that one
// call, and the next call reads again. Once an answer is in the cache, a later
// read that throws does not replace it: Next keeps handing out the last good one.
// Supabase answers { data, error } instead of throwing, hence the explicit checks.

const readShopSettings = unstable_cache(
  async (): Promise<GcShopSettings> => {
    const { data, error } = await giftshopAdminClient()
      .from('gc_shop_settings')
      .select('*')
      .eq('id', 1)
      .single()
    if (error) throw new Error(error.message)
    // The migration seeds row 1 and nothing deletes it: its absence is a failed read, not a setting.
    // (.single() already reports it as an error; this covers an answer with neither.)
    if (!data) throw new Error('gc_shop_settings answered without row 1')
    // Never throws: pick-up is simply off when it cannot be read (see pickupBranchesFor).
    const client = giftshopAdminClient()
    // Likewise never throws: the sender name is simply off when its column cannot be confirmed.
    return {
      ...DEFAULT_SHOP_SETTINGS,
      ...data,
      pickupBranches: await pickupBranchesFor(client, data),
      senderNameEnabled: await senderNameAvailable(client),
    }
  },
  ['gc-shop-settings'],
  { tags: [GIFTSHOP_TAG], revalidate: 600 }
)

/**
 * The shop's saved settings, or a throw when they could not be read. For work
 * that must not go ahead on the defaults because it cannot be taken back:
 * issuing a card (serial series, branch), selling it in Mindbody (branch),
 * sending the receipt (the staff notice goes with it, once). The caller's own
 * retry, in the end the cron, runs it again.
 */
export async function requireShopSettings(): Promise<GcShopSettings> {
  try {
    return await readShopSettings()
  } catch (e) {
    throw new Error(`shop settings could not be read: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/**
 * The shop's settings; the closed-shop defaults, for this call only, when they
 * could not be read. For questions where "closed" is a safe answer (is the shop
 * open, is WhatsApp delivery on); see requireShopSettings for the rest.
 */
export async function getShopSettings(): Promise<GcShopSettings> {
  try {
    return await readShopSettings()
  } catch (e) {
    console.error('gift shop settings not read, defaults used for this call:', e instanceof Error ? e.message : e)
    return DEFAULT_SHOP_SETTINGS
  }
}

const readActiveCatalog = unstable_cache(
  async (): Promise<GcCatalogItem[]> => {
    const { data, error } = await giftshopAdminClient()
      .from('gc_catalog_items')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    if (error) throw new Error(error.message)
    // No active items is an empty list, which is kept; no list at all is a failed read.
    if (!data) throw new Error('gc_catalog_items answered without a list')
    // select('*') tolerates the column not existing yet (migration pending): normalise to null.
    return (data as GcCatalogItem[]).map((i) => ({ ...i, sale_amount_cents: i.sale_amount_cents ?? null }))
  },
  ['gc-catalog-active'],
  { tags: [GIFTSHOP_TAG], revalidate: 600 }
)

/** The cards on sale; none, for this call only, when the catalogue could not be read. */
export async function getActiveCatalog(): Promise<GcCatalogItem[]> {
  try {
    return await readActiveCatalog()
  } catch (e) {
    console.error('gift card catalogue not read, none offered for this call:', e instanceof Error ? e.message : e)
    return []
  }
}

/** ITBMS on experience cards (monetary cards charge face value). */
export function itbmsCentsFor(item: Pick<GcCatalogItem, 'kind' | 'amount_cents'>): number {
  if (item.kind !== 'experience') return 0
  const rate = Number(process.env.NEXT_PUBLIC_ITBM_RATE || '0.07')
  return Math.round(item.amount_cents * rate)
}
