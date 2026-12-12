import { describe, it, expect, vi, beforeEach } from 'vitest'

const features = vi.hoisted(() => ({ bag: true, prepay: false, giftShop: true }))
vi.mock('@/lib/nav', () => ({ FEATURES: features }))

import { findActiveItem, pickupMenuFrom, resolveNav } from './adminNav'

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

describe('the "Por entregar" entry (cards to be picked up at a spa)', () => {
  const pickupOf = (nav: ReturnType<typeof resolveNav>) =>
    [...nav.flatItems, ...nav.groups.flatMap((g) => g.items)].find((i) => i.href === '/admin/giftcards/pickups')

  it.each([false, true])('gives it to both desks, with the count of cards not yet handed over (online sales %s)', (onlineSales) => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales, pickupEnabled: true, pickupPending: 3 })

    expect(pickupOf(nav)).toMatchObject({ label: 'Por entregar', badge: 3 })
    expect(hrefs(nav).slice(0, 3)).toEqual(['/admin/giftcards/issue', '/admin/giftcards/issued', '/admin/giftcards/pickups'])
  })

  it('gives it to a full admin in the operations group, right after Gift Cards', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: false, pickupEnabled: true, pickupPending: 0 })
    const ops = nav.groups.find((g) => g.id === 'operacion')!.items.map((i) => i.href)

    expect(ops.indexOf('/admin/giftcards/pickups')).toBe(ops.indexOf('/admin/giftcards') + 1)
    expect(pickupOf(nav)?.badge).toBeUndefined()
  })

  it('still shows it while cards are waiting after pick-up was switched off', () => {
    const desk = resolveNav({ isMobileManager: false, isLocationRestricted: true, pickupEnabled: false, pickupPending: 2 })
    const admin = resolveNav({ isMobileManager: false, isLocationRestricted: false, pickupEnabled: false, pickupPending: 2 })

    expect(pickupOf(desk)?.badge).toBe(2)
    expect(pickupOf(admin)?.badge).toBe(2)
  })

  it('leaves it out when pick-up is off and nothing is waiting', () => {
    for (const isLocationRestricted of [true, false]) {
      const nav = resolveNav({ isMobileManager: false, isLocationRestricted, pickupEnabled: false, pickupPending: 0 })
      expect(pickupOf(nav)).toBeUndefined()
    }
    expect(pickupOf(resolveNav({ isMobileManager: false, isLocationRestricted: true }))).toBeUndefined()
  })

  it('never gives it to a mobile manager', () => {
    const nav = resolveNav({ isMobileManager: true, isLocationRestricted: false, pickupEnabled: true, pickupPending: 5 })
    expect(pickupOf(nav)).toBeUndefined()
  })

  it('names the screen in the mobile bar', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: true, pickupEnabled: true, pickupPending: 0 })
    expect(findActiveItem('/admin/giftcards/pickups', nav)?.item.label).toBe('Por entregar')
  })
})

describe('pickupMenuFrom (the answer of GET /api/admin/giftcards/pickups, for the menu)', () => {
  it('takes whether pick-up is on and how many cards wait', () => {
    expect(pickupMenuFrom(true, { rows: [], pending: 4, enabled: true })).toEqual({ pickupEnabled: true, pickupPending: 4 })
    expect(pickupMenuFrom(true, { rows: [], pending: 0, enabled: false })).toEqual({ pickupEnabled: false, pickupPending: 0 })
  })

  it('leaves the entry out on a refused or unreadable answer', () => {
    expect(pickupMenuFrom(false, { error: 'Unauthorized' })).toEqual({ pickupEnabled: false, pickupPending: 0 })
    expect(pickupMenuFrom(true, null)).toEqual({ pickupEnabled: false, pickupPending: 0 })
    expect(pickupMenuFrom(true, { pending: 'x', enabled: 'yes' })).toEqual({ pickupEnabled: false, pickupPending: 0 })
  })
})

describe('the "Correos" entry (the offer emails)', () => {
  const all = (nav: ReturnType<typeof resolveNav>) => [
    ...nav.topItems,
    ...nav.flatItems,
    ...nav.groups.flatMap((g) => g.items),
  ]

  it('is in a full admin\'s menu', () => {
    const nav = resolveNav({ isMobileManager: false, isLocationRestricted: false })
    expect(all(nav).find((i) => i.href === '/admin/correos')).toMatchObject({ label: 'Correos', fullAdminOnly: true })
  })

  it('is in no one else\'s', () => {
    const manager = resolveNav({ isMobileManager: true, isLocationRestricted: false })
    const desk = resolveNav({ isMobileManager: false, isLocationRestricted: true, onlineSales: true, pickupEnabled: true })
    expect(all(manager).map((i) => i.href)).not.toContain('/admin/correos')
    expect(all(desk).map((i) => i.href)).not.toContain('/admin/correos')
  })
})
