import type { SupabaseClient } from '@supabase/supabase-js'
import { onlineSalesAccess } from '@/lib/giftcards/onlineSalesAccess'

// The admin pages gift card staff locked to a branch may open. The route guard
// (src/proxy.ts) sends them to "Emitir Gift Card" from anywhere else.

/** Orders paid on the site, and the gift cards sold there. */
const ONLINE_SALES_PAGES = ['/admin/pedidos', '/admin/giftcards/orders']

export function isOnlineSalesPage(pathname: string): boolean {
  return ONLINE_SALES_PAGES.includes(pathname)
}

/**
 * Issue, the issued list, a card's detail / print / edit pages, the staff
 * manual and "Por entregar" (the cards to be picked up at the desk's spa; its
 * API shows a desk only its own spa), for every branch. The online sales pages
 * for the branch that manages them and, to look only, for the other branch
 * (lib/giftcards/onlineSalesAccess.ts).
 */
export function locationAdminMayOpen(pathname: string, onlineSales: boolean): boolean {
  return (
    pathname === '/admin/giftcards/issue' ||
    pathname === '/admin/giftcards/issued' ||
    pathname === '/admin/giftcards/manual' ||
    pathname === '/admin/giftcards/pickups' ||
    /^\/admin\/giftcards\/issued\/[^/]+$/.test(pathname) ||
    /^\/admin\/giftcards\/issued\/[^/]+\/(print|edit)$/.test(pathname) ||
    (onlineSales && isOnlineSalesPage(pathname))
  )
}

/**
 * What the route guard asks for each admin page a branch desk opens. The
 * database is asked only for an online sales page, and with `serviceClient`:
 * the shop's setting is not readable with a staff session.
 *
 * A check that was not answered keeps the page closed for this request (the
 * desk lands on "Emitir Gift Card" and the next click asks again): a guard
 * does not open on a question nobody answered.
 */
export async function branchDeskMayOpen(
  pathname: string,
  locationConfigId: string,
  serviceClient: () => SupabaseClient
): Promise<boolean> {
  if (!isOnlineSalesPage(pathname)) return locationAdminMayOpen(pathname, false)
  try {
    // 'view' opens the pages too: their APIs refuse that desk every action.
    const access = await onlineSalesAccess(serviceClient(), locationConfigId)
    return access === 'branch' || access === 'view'
  } catch (e) {
    console.error(`admin guard: ${pathname} kept closed,`, e instanceof Error ? e.message : e)
    return false
  }
}
