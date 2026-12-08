import { describe, it, expect, vi } from 'vitest'
import { fakeSupabase } from '@/lib/testing/fakeSupabase'
import { branchDeskMayOpen, isOnlineSalesPage, locationAdminMayOpen } from './locationAdminPages'

describe('locationAdminMayOpen', () => {
  const always = [
    '/admin/giftcards/issue',
    '/admin/giftcards/issued',
    '/admin/giftcards/manual',
    '/admin/giftcards/issued/3f2a9c1e',
    '/admin/giftcards/issued/3f2a9c1e/print',
    '/admin/giftcards/issued/3f2a9c1e/edit',
    '/admin/giftcards/pickups',
  ]
  const never = [
    '/admin',
    '/admin/giftcards',
    '/admin/giftcards/shop',
    '/admin/giftcards/config',
    '/admin/giftcards/issued/3f2a9c1e/other',
    '/admin/giftcards/pickups/x',
    '/admin/kpis',
    '/admin/configuracion',
  ]
  const onlineSales = ['/admin/pedidos', '/admin/giftcards/orders']

  it('keeps branch staff in the gift card pages they had', () => {
    for (const path of always) {
      expect(locationAdminMayOpen(path, false), path).toBe(true)
      expect(locationAdminMayOpen(path, true), path).toBe(true)
    }
    for (const path of never) {
      expect(locationAdminMayOpen(path, false), path).toBe(false)
      expect(locationAdminMayOpen(path, true), path).toBe(false)
    }
  })

  it('opens the online sales pages only to the branch that manages them', () => {
    for (const path of onlineSales) {
      expect(isOnlineSalesPage(path), path).toBe(true)
      expect(locationAdminMayOpen(path, true), path).toBe(true)
      expect(locationAdminMayOpen(path, false), path).toBe(false)
    }
  })

  it('does not take another page for an online sales page', () => {
    for (const path of [...always, ...never, '/admin/pedidos/x', '/admin/giftcards/orders/x', '/admin/pedidosx']) {
      expect(isOnlineSalesPage(path), path).toBe(false)
    }
    expect(locationAdminMayOpen('/admin/pedidos/x', true)).toBe(false)
  })
})

// What the route guard asks for each page a branch desk opens.
describe('branchDeskMayOpen', () => {
  const tables = () => ({
    gift_card_serial_config: [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ],
    gc_shop_settings: [{ id: 1, default_mindbody_location_id: 2 }],
  })
  const db = (notRead?: string) => {
    let asked = 0
    const client = () => {
      asked++
      return fakeSupabase(tables(), { readFails: (table) => table === notRead })
    }
    return { client, asked: () => asked }
  }

  it('opens the gift card pages of every branch without asking the database', async () => {
    const { client, asked } = db()

    expect(await branchDeskMayOpen('/admin/giftcards/issue', 'cfg-cde', client)).toBe(true)
    expect(await branchDeskMayOpen('/admin/giftcards/issued/abc/print', 'cfg-sf', client)).toBe(true)
    expect(await branchDeskMayOpen('/admin/giftcards/pickups', 'cfg-cde', client)).toBe(true)
    expect(await branchDeskMayOpen('/admin/giftcards/pickups', 'cfg-sf', client)).toBe(true)
    expect(asked()).toBe(0)
  })

  it('keeps the rest of the admin closed without asking the database', async () => {
    const { client, asked } = db()

    expect(await branchDeskMayOpen('/admin', 'cfg-sf', client)).toBe(false)
    expect(await branchDeskMayOpen('/admin/giftcards/shop', 'cfg-sf', client)).toBe(false)
    expect(asked()).toBe(0)
  })

  it.each(['/admin/pedidos', '/admin/giftcards/orders'])(
    'opens %s for the desk of the branch online sales are recorded at',
    async (page) => {
      expect(await branchDeskMayOpen(page, 'cfg-sf', db().client)).toBe(true)
    }
  )

  // That desk looks the online sales up for a customer; the APIs behind the
  // pages refuse it every action.
  it.each(['/admin/pedidos', '/admin/giftcards/orders'])('opens %s for the desk of the other branch too', async (page) => {
    expect(await branchDeskMayOpen(page, 'cfg-cde', db().client)).toBe(true)
  })

  it.each(['/admin/pedidos', '/admin/giftcards/orders'])('keeps %s closed for a desk whose branch is not known', async (page) => {
    expect(await branchDeskMayOpen(page, 'cfg-gone', db().client)).toBe(false)
  })

  it('keeps the online sales pages closed when the access could not be checked', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await branchDeskMayOpen('/admin/pedidos', 'cfg-sf', db('gc_shop_settings').client)).toBe(false)
    expect(log).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })
})
