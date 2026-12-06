import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'

// The bag's checkout has its own switch, checkout_settings.checkout_enabled:
// with it off POST /api/checkout refuses every payment. That route reads the
// switch itself, uncached, on each payment; this reader is for pages that
// advertise buying online and must not do so while payment is off.

// The cached reader THROWS when the database did not answer, so Next's data
// cache keeps nothing and the next call reads again (see giftshop/data.ts).
// The switch is changed by hand in the database, with no admin screen to
// refresh a tag, so the answer is kept for one minute only.
const readCheckoutEnabled = unstable_cache(
  async (): Promise<boolean> => {
    const { data, error } = await createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    )
      .from('checkout_settings')
      .select('checkout_enabled')
      .eq('id', 1)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('checkout_settings answered without row 1')
    return data.checkout_enabled === true
  },
  ['checkout-enabled'],
  { revalidate: 60 }
)

/**
 * Is the bag's online payment switched on? "Off" when the switch is off, was
 * never set, or could not be read: the safe answer for a page deciding whether
 * to advertise buying online.
 */
export async function isCheckoutEnabled(): Promise<boolean> {
  try {
    return await readCheckoutEnabled()
  } catch (e) {
    console.error('checkout switch not read, counted as off for this call:', e instanceof Error ? e.message : e)
    return false
  }
}
