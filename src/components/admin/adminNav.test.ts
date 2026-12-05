import { describe, it, expect, vi, beforeEach } from 'vitest'

const features = vi.hoisted(() => ({ bag: true, prepay: false, giftShop: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: features }))

import { findActiveItem, resolveNav } from './adminNav'

const hrefs = (nav: ReturnType<typeof resolveNav>) => nav.flatItems.map((i) => i.href)

beforeEach(() => {
  features.bag = true
})

describe('resolveNav for gift card staff locked to a branch', () => {
  it('shows the two gift card entries, as before, to a branch that does not manage online sales', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales: false })

    expect(hrefs(nav)).toEqual(['/admin/giftcards/issue', '/admin/giftcards/issued'])
    expect(nav.groups).toEqual([])
    expect(nav.topItems).toEqual([])
  })

  it('adds the online sales and the cards sold online for the branch that manages them', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales: true })

    expect(nav.flatItems.map((i) => [i.href, i.label])).toEqual([
      ['/admin/giftcards/issue', 'Emitir Gift Card'],
      ['/admin/giftcards/issued', 'Emitidas'],
      ['/admin/pedidos', 'Ventas online'],
      ['/admin/giftcards/orders', 'Tarjetas online'],
    ])
    expect(nav.groups).toEqual([])
  })

  it('leaves out the sales screen while buying through the bag is switched off', () => {
    features.bag = false

    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales: true })

    expect(hrefs(nav)).toEqual(['/admin/giftcards/issue', '/admin/giftcards/issued', '/admin/giftcards/orders'])
  })

  it('names the screen in the mobile bar', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales: true })

    expect(findActiveItem('/admin/pedidos', nav)?.item.label).toBe('Ventas online')
    expect(findActiveItem('/admin/giftcards/orders', nav)?.item.label).toBe('Tarjetas online')
  })
})

describe('resolveNav for everyone else', () => {
  it('gives a full admin the same menu whatever the online sales flag says', () => {
    const plain = resolveNav({ isMobileManager: false, isLocationRestricted: false })
    const flagged = resolveNav({ isMobileManager: false, isLocationRestricted: false, onlineSales: true })

    expect(flagged).toEqual(plain)
    expect(plain.flatItems).toEqual([])
    expect(plain.groups.length).toBeGreaterThan(0)
  })

  it('gives a mobile manager no online sales entries', () => {
    const nav = resolveNav({ isMobileManager: true, isLocationRestricted: false, onlineSales: true })

    expect(nav.flatItems).toEqual([])
    expect(nav.groups.flatMap((g) => g.items.map((i) => i.href))).not.toContain('/admin/giftcards/orders')
  })
})
