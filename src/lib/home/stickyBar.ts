import { GIFT_SHOP_PATH } from '@/lib/nav'

/** Pages where the sticky button never shows: booking, gift shop, checkout. */
export function stickyHiddenOnPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, '')
  const rest = path.split('/').slice(2).join('/')
  return (
    rest === 'reservar' ||
    rest.startsWith('reservar/') ||
    `/${rest}` === GIFT_SHOP_PATH ||
    rest === 'checkout' ||
    rest.startsWith('checkout/')
  )
}

export function stickyVisible(s: {
  pathname: string
  panelOpen: boolean
  bagOpen: boolean
  hideMarkerInView: boolean
}): boolean {
  return !s.panelOpen && !s.bagOpen && !s.hideMarkerInView && !stickyHiddenOnPath(s.pathname)
}
