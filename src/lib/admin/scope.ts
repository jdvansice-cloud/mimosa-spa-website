import { createClient } from '@/lib/supabase/server'
import { giftshopAdminClient } from '@/lib/giftshop/data'
import { onlineSalesAccess } from '@/lib/giftcards/onlineSalesAccess'

export interface AdminScope {
  isLocationRestricted: boolean
  locationName: string | null
  isMobileManager: boolean
  /**
   * A branch desk that also gets the online sales screens in its menu: the
   * desk of the branch those sales are recorded at, and the desk of the other
   * branch, which only looks at them. Never set for a full admin, whose menu
   * has them already.
   */
  onlineSales: boolean
}

const NO_SCOPE: AdminScope = {
  isLocationRestricted: false,
  locationName: null,
  isMobileManager: false,
  onlineSales: false,
}

/**
 * The menu only: the pages and their APIs ask for themselves. So a check that
 * was not answered leaves the two entries out of this render (and says so in
 * the log) instead of failing the whole admin layout.
 */
async function deskHasOnlineSales(locationConfigId: string): Promise<boolean> {
  try {
    const access = await onlineSalesAccess(giftshopAdminClient(), locationConfigId)
    return access === 'branch' || access === 'view'
  } catch (e) {
    console.error('admin menu: online sales left out,', e instanceof Error ? e.message : e)
    return false
  }
}

/**
 * Resolve the logged-in user's admin scope (location-restricted or
 * Mobile-Manager-only) from the session cookie.
 *
 * Returns the unrestricted scope when there's no session — the client-side
 * ProtectedRoute is what actually gates access.
 */
export async function getAdminScope(): Promise<AdminScope> {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NO_SCOPE

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, gift_card_location_config_id')
      .eq('id', user.id)
      .single<{ role: string; gift_card_location_config_id: string | null }>()

    if (profile?.role === 'mobile_manager') {
      return { ...NO_SCOPE, isMobileManager: true }
    }

    if (!profile?.gift_card_location_config_id) {
      return NO_SCOPE
    }

    const [{ data: config }, onlineSales] = await Promise.all([
      supabase
        .from('gift_card_serial_config')
        .select('location_name')
        .eq('id', profile.gift_card_location_config_id)
        .single<{ location_name: string }>(),
      deskHasOnlineSales(profile.gift_card_location_config_id),
    ])

    return {
      isLocationRestricted: true,
      locationName: config?.location_name ?? null,
      isMobileManager: false,
      onlineSales,
    }
  } catch {
    return NO_SCOPE
  }
}
