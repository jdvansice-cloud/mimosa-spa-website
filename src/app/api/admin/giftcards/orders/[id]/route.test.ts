import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resetWorld, world } from '@/lib/testing/orderPipelineWorld'
import { finishedOrder, issuedCard, seedShop } from '@/lib/testing/giftShopOrder'
import { EMAIL_ONLY_RESEND } from '@/lib/giftshop/whatsappState'

// "Retry" on an order of the admin gift card list, with the real card engine.
// Only what leaves the process is replaced (database, Mindbody, mail): see
// lib/testing/orderPipelineWorld.ts. The person asking is a signed-in admin.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))
// Who is asking. A full admin unless a test says otherwise.
const FULL_ADMIN = { userId: 'admin-1', email: null, locationConfigId: null as string | null }
const who = vi.hoisted(() => ({ ctx: null as { userId: string; email: null; locationConfigId: string | null } | null }))
vi.mock('@/lib/giftcards/auth', () => ({ getGiftCardAdminContext: async () => who.ctx }))

import { POST } from './route'

const act = async (body: Record<string, string>) => {
  const res = await POST(
    new NextRequest('https://mimosa.example/api/admin/giftcards/orders/gc1', { method: 'POST', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: 'gc1' }) }
  )
  return { status: res.status, body: await res.json() }
}

const retryTheSale = async () => {
  const res = await POST(
    new NextRequest('https://mimosa.example/api/admin/giftcards/orders/gc1', {
      method: 'POST',
      body: JSON.stringify({ action: 'retry_mindbody' }),
    }),
    { params: Promise.resolve({ id: 'gc1' }) }
  )
  return { status: res.status, body: await res.json() }
}

const order = () => world.tables.gc_orders[0]

beforeEach(() => {
  resetWorld()
  who.ctx = { ...FULL_ADMIN }
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('retrying the Mindbody sale of a gift card order from the admin list', () => {
  const failedSale = () =>
    finishedOrder({
      mindbody_status: 'failed',
      mindbody_error: 'Mindbody API error: 500 - Internal Server Error',
      mindbody_attempts: 5,
      mindbody_registered_at: null,
    })

  it('posts the sale of an order whose sale failed, also after the cron gave up on it', async () => {
    seedShop(failedSale(), [issuedCard()])

    const answer = await retryTheSale()

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_error: null })
  })

  // The list is not live: the cron may have posted the sale since it was loaded.
  it('posts nothing for an order that is already sold', async () => {
    seedShop(finishedOrder(), [issuedCard()])

    await retryTheSale()

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'registered' })
  })

  // Nor does the list show a sale that another run took since and is posting
  // now, or one whose run stopped before it could write the outcome: the order
  // says "waiting", and Mindbody may have the sale already.
  it('posts nothing for a finished order whose sale is waiting, and leaves it for staff to settle', async () => {
    seedShop(
      finishedOrder({ mindbody_status: 'pending', mindbody_attempts: 1, mindbody_registered_at: null }),
      [issuedCard()]
    )

    const answer = await retryTheSale()

    expect(answer.status).toBe(200)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'pending', mindbody_attempts: 1 })
  })

  it('answers with the error, and leaves the sale as failed, when the engine cannot read the order', async () => {
    seedShop(failedSale(), [issuedCard()])
    // The route's own look at the order is answered; the engine's is not.
    world.rowReadsAnswered = { gc_orders: [true, false] }

    const answer = await retryTheSale()

    expect(answer.status).toBe(500)
    expect(world.giftCardSaleBranches).toEqual([])
    // Still failed: the list still offers "retry", and the cron still sees it.
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 5 })
  })
})

// Gift card staff locked to a branch (the front desks). Online sales are
// recorded at the branch the shop's setting names (2, San Francisco, in
// seedShop), and only that branch's desk works on them.
describe('the actions on a gift card order, for gift card staff locked to a branch', () => {
  const failedSale = () =>
    finishedOrder({
      mindbody_status: 'failed',
      mindbody_error: 'Mindbody API error: 500 - Internal Server Error',
      mindbody_attempts: 5,
      mindbody_registered_at: null,
    })
  /** Seed first: seedShop replaces every table. */
  const asDeskOf = (branch: 'cde' | 'sf') => {
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: `cfg-${branch}` }
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ]
  }

  it('lets the desk of the branch the sales are recorded at post a failed sale again', async () => {
    seedShop(failedSale(), [issuedCard()])
    asDeskOf('sf')

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
  })

  it('refuses that desk "mark as paid", which rests on the Tilopay portal, and leaves the order as it was', async () => {
    seedShop(finishedOrder({ status: 'pending', paid_at: null, tilopay_tpt: null }), [])
    asDeskOf('sf')

    const answer = await act({ action: 'mark_paid', tpt: '6590904' })

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/administración/)
    expect(order()).toMatchObject({ status: 'pending', paid_at: null, tilopay_tpt: null })
    expect(world.giftCardSaleBranches).toEqual([])
  })

  // The desk of the other branch looks the online sales up for a customer who
  // calls, and does nothing to them: not even what the shop branch's desk may.
  it('refuses the desk of the other branch, says it only looks, and posts nothing', async () => {
    seedShop(failedSale(), [issuedCard()])
    asDeskOf('cde')
    const before = JSON.stringify(world.tables)

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/solo puede consultar/)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(JSON.stringify(world.tables)).toBe(before)
  })

  it('refuses the desk of the other branch "mark as paid" and an action nobody knows, and leaves the order unpaid', async () => {
    seedShop(finishedOrder({ status: 'pending', paid_at: null, tilopay_tpt: null }), [])
    asDeskOf('cde')
    const before = JSON.stringify(world.tables)

    const paid = await act({ action: 'mark_paid', tpt: '6590904' })
    const unknown = await act({ action: 'something_new' })

    expect(paid.status).toBe(403)
    expect(paid.body.error).toMatch(/solo puede consultar/)
    expect(unknown.status).toBe(403)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(JSON.stringify(world.tables)).toBe(before)
  })

  // "Reenviar" of the list sends everything again, the WhatsApp included.
  it('refuses the desk of the other branch the "Reenviar" of the list, and messages nobody', async () => {
    seedShop(
      finishedOrder({ delivery_whatsapp: true, recipient_phone: '50761234567', whatsapp_sent_at: '2026-12-06T15:00:00.000Z' }),
      [issuedCard()]
    )
    asDeskOf('cde')
    const before = JSON.stringify(world.tables)

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/solo puede consultar/)
    expect(world.emails).toEqual([])
    expect(world.whatsapps).toEqual([])
    expect(JSON.stringify(world.tables)).toBe(before)
  })

  it('refuses a desk whose branch is not known, and posts nothing', async () => {
    seedShop(failedSale(), [issuedCard()])
    asDeskOf('cde')
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: 'cfg-gone' }

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/no tiene acceso a las ventas online/)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed' })
  })

  it('does nothing, and says so, when the access could not be checked', async () => {
    seedShop(failedSale(), [issuedCard()])
    asDeskOf('sf')
    world.failedReads = ['gift_card_serial_config']

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(500)
    expect(answer.body.error).toMatch(/No se pudo comprobar/)
    expect(world.giftCardSaleBranches).toEqual([])
  })

  it('refuses that desk a card recorded at the other branch, and posts nothing', async () => {
    seedShop({ ...failedSale(), mindbody_location_id: 1 }, [issuedCard()])
    asDeskOf('sf')

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(403)
    expect(answer.body.error).toMatch(/otra sucursal/)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed' })
  })
})

// Any gift card staff may send the email of an online card again from the card
// page ("Reenviar correo", which asks for the email alone). The desk that only
// looks at the online sales keeps that button and gets nothing else: not the
// "Reenviar" of the list, and not a gift still waiting for its day.
describe('resending the email of an online card from the card page, for a desk that does not work on the online sales', () => {
  const asDeskOf = (branch: 'cde' | 'sf') => {
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: `cfg-${branch}` }
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ]
  }
  const tomorrow = () => new Date(Date.now() + 24 * 3600 * 1000).toISOString()

  it('sends the email of a sent card again', async () => {
    seedShop(finishedOrder(), [issuedCard()])
    asDeskOf('cde')

    const answer = await act(EMAIL_ONLY_RESEND)

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
    expect(order().email_sent_at).not.toBeNull()
  })

  it('refuses a card scheduled for a later day that is not sent yet, and leaves it untouched', async () => {
    seedShop(finishedOrder({ scheduled_send_at: tomorrow(), email_sent_at: null }), [issuedCard()])
    asDeskOf('cde')

    const answer = await act(EMAIL_ONLY_RESEND)

    expect(answer.status).toBe(409)
    expect(answer.body.error).toMatch(/^Este regalo está programado para el .+\. Todavía no se ha enviado\.$/)
    expect(order().email_sent_at).toBeNull()
    expect(order().whatsapp_sent_at).toBeNull()
    expect(world.emails).toEqual([])
  })

  // A lock that points at no branch: the email alone, as for every desk.
  it('sends it for a desk whose branch is not known, and only when the email alone is asked for', async () => {
    seedShop(finishedOrder(), [issuedCard()])
    asDeskOf('cde')
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: 'cfg-gone' }

    const everything = await act({ action: 'resend' })
    expect(everything.status).toBe(403)
    expect(world.emails).toEqual([])

    const emailAlone = await act(EMAIL_ONLY_RESEND)
    expect(emailAlone).toEqual({ status: 200, body: { ok: true } })
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
  })

  it('refuses someone who is not signed in as gift card staff, and sends nothing', async () => {
    seedShop(finishedOrder(), [issuedCard()])
    asDeskOf('cde')
    who.ctx = null

    const answer = await act(EMAIL_ONLY_RESEND)

    expect(answer.status).toBe(401)
    expect(world.emails).toEqual([])
  })

  it('refuses that desk "mark as paid" and any unknown action', async () => {
    seedShop(finishedOrder({ status: 'pending', paid_at: null, tilopay_tpt: null }), [])
    asDeskOf('cde')

    expect((await act({ action: 'mark_paid', tpt: '1' })).status).toBe(403)
    expect((await act({ action: 'whatever' })).status).toBe(403)
    expect(order()).toMatchObject({ status: 'pending', tilopay_tpt: null })
  })

  it('still refuses that desk every other action', async () => {
    seedShop(failedSaleOrder(), [issuedCard()])
    asDeskOf('cde')

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(403)
    expect(world.giftCardSaleBranches).toEqual([])
  })

  it('leaves the desk of the shop branch as it was: a scheduled card is sent again', async () => {
    seedShop(finishedOrder({ scheduled_send_at: tomorrow(), email_sent_at: null }), [issuedCard()])
    asDeskOf('sf')

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(200)
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
  })

  it('leaves a full admin as it was: a scheduled card is sent again', async () => {
    seedShop(finishedOrder({ scheduled_send_at: tomorrow(), email_sent_at: null }), [issuedCard()])

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(200)
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
  })

  it('does nothing, and says so, when the access could not be checked', async () => {
    seedShop(finishedOrder(), [issuedCard()])
    asDeskOf('cde')
    world.failedReads = ['gift_card_serial_config']

    const answer = await act(EMAIL_ONLY_RESEND)

    expect(answer.status).toBe(500)
    expect(world.emails).toEqual([])
  })
})

const failedSaleOrder = () =>
  finishedOrder({ mindbody_status: 'failed', mindbody_error: 'x', mindbody_attempts: 5, mindbody_registered_at: null })

// The desk of the shop branch sends again, from the card page, the email of a
// card recorded at another branch (one bought in a bag with a service): like
// the desk with no access, and not a gift still waiting for its day.
describe('resending the email of a card recorded at another branch, for the desk of the shop branch', () => {
  const asShopDesk = () => {
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: 'cfg-sf' }
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ]
  }
  const tomorrow = () => new Date(Date.now() + 24 * 3600 * 1000).toISOString()

  it('sends the email again', async () => {
    seedShop(finishedOrder({ mindbody_location_id: 1 }), [issuedCard()])
    asShopDesk()

    const answer = await act({ action: 'resend' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
  })

  it('refuses such a card scheduled for a later day that is not sent yet, and leaves it untouched', async () => {
    seedShop(finishedOrder({ mindbody_location_id: 1, scheduled_send_at: tomorrow(), email_sent_at: null }), [issuedCard()])
    asShopDesk()

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(409)
    expect(answer.body.error).toMatch(/^Este regalo está programado para el .+\. Todavía no se ha enviado\.$/)
    expect(order().email_sent_at).toBeNull()
    expect(world.emails).toEqual([])
  })

  it('still refuses that desk the other actions on such a card', async () => {
    seedShop({ ...failedSaleOrder(), mindbody_location_id: 1 }, [issuedCard()])
    asShopDesk()

    const answer = await act({ action: 'retry_mindbody' })

    expect(answer.status).toBe(403)
    expect(world.giftCardSaleBranches).toEqual([])
  })
})

// A refunded purchase does not get its working card link handed out again by
// a spa desk: la gerencia decides. A full admin is not stopped here.
describe('resending the email of a refunded purchase', () => {
  const asDeskOf = (branch: 'cde' | 'sf') => {
    who.ctx = { userId: 'desk-1', email: null, locationConfigId: `cfg-${branch}` }
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', mindbody_location_id: 1 },
      { id: 'cfg-sf', mindbody_location_id: 2 },
    ]
  }
  const refundedShopOrder = () => finishedOrder({ refunded_at: '2026-12-04T18:00:00.000Z', refund_amount_cents: 10000 })
  const bagCard = () => finishedOrder({ order_number: 'MO-261204A7-G1' })
  const seedBag = (purchaseStatus: string, paymentStatus: string) => {
    seedShop(bagCard(), [issuedCard()])
    world.tables.orders = [{ id: 'ord-7', order_number: 'MO-261204A7', status: purchaseStatus }]
    world.tables.order_payments = [{ id: 'pay-7', order_id: 'ord-7', status: paymentStatus }]
  }

  for (const branch of ['sf', 'cde'] as const) {
    it(`refuses the ${branch} desk on a refunded shop order, sends nothing and leaves the row as it was`, async () => {
      seedShop(refundedShopOrder(), [issuedCard()])
      asDeskOf(branch)
      const before = { ...order() }

      // From the card page, the one place both desks can ask from.
      const answer = await act(EMAIL_ONLY_RESEND)

      expect(answer).toEqual({ status: 403, body: { error: 'Con reembolso: consultar a la gerencia' } })
      expect(world.emails).toEqual([])
      expect(order()).toEqual(before)
    })
  }

  it('refuses a desk on a bag card whose purchase was refunded (payment refunded)', async () => {
    seedBag('paid', 'refunded')
    asDeskOf('sf')

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(403)
    expect(world.emails).toEqual([])
  })

  it('lets a desk send a bag card whose purchase has no refund', async () => {
    seedBag('paid', 'captured')
    asDeskOf('sf')

    const answer = await act({ action: 'resend' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
  })

  it('answers 500 and sends nothing when the purchase cannot be read', async () => {
    seedBag('paid', 'captured')
    asDeskOf('sf')
    world.failedReads = ['orders']

    const answer = await act({ action: 'resend' })

    expect(answer.status).toBe(500)
    expect(world.emails).toEqual([])
  })

  it('leaves a full admin as it was: a refunded purchase is sent again', async () => {
    seedShop(refundedShopOrder(), [issuedCard()])

    const answer = await act({ action: 'resend' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
  })
})

// "Reenviar" is the one way a WhatsApp that failed is tried again: the engine
// makes one attempt by itself and then leaves the order, with its reason, for
// staff.
describe('"Reenviar" on a card whose WhatsApp did not arrive', () => {
  const seedFailedWhatsapp = () => {
    seedShop(
      finishedOrder({
        delivery_email: false, recipient_email: null,
        delivery_whatsapp: true, recipient_phone: '50766123456', whatsapp_error: 'not on WhatsApp',
      }),
      [issuedCard()]
    )
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    world.watiConfigured = true
  }

  it('tries the WhatsApp again and forgets the old reason', async () => {
    seedFailedWhatsapp()

    const answer = await act({ action: 'resend' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.whatsapps.map((w) => w.phone)).toEqual(['50766123456'])
    expect(order().whatsapp_error).toBeNull()
    expect(order().whatsapp_sent_at).not.toBeNull()
  })

  it('keeps the new reason when it fails again', async () => {
    seedFailedWhatsapp()
    world.watiRefuses = true

    await act({ action: 'resend' })

    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Template not found' })
  })

  // The card page's button reads "Reenviar correo", and any gift card desk
  // may press it. It asks for the email alone: a recipient who already has
  // the WhatsApp is not messaged again from the spa's number.
  describe('asked for the email alone (the card page\'s "Reenviar correo")', () => {
    const SENT = '2026-12-05T15:00:00.000Z'
    const DELIVERED = '2026-12-05T15:01:00.000Z'
    const seedWhatsapp = (over: Record<string, unknown>) => {
      seedShop(
        finishedOrder({ delivery_email: false, recipient_email: null, delivery_whatsapp: true, recipient_phone: '50766123456', ...over }),
        [issuedCard()]
      )
      world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
      world.watiConfigured = true
    }

    it('sends the buyer\'s copy again and no WhatsApp, and the order still reads as delivered', async () => {
      seedWhatsapp({ whatsapp_sent_at: SENT, whatsapp_delivered_at: DELIVERED })

      const answer = await act(EMAIL_ONLY_RESEND)

      expect(answer).toEqual({ status: 200, body: { ok: true } })
      expect(world.whatsapps).toEqual([])
      expect(order()).toMatchObject({ whatsapp_sent_at: SENT, whatsapp_delivered_at: DELIVERED })
      expect(world.emails.some((mail) => mail.to === 'ana@example.com')).toBe(true)
    })

    it('does not try a failed WhatsApp again: that is the list\'s "Reenviar"', async () => {
      seedWhatsapp({ whatsapp_error: 'not on WhatsApp' })

      await act(EMAIL_ONLY_RESEND)

      expect(world.whatsapps).toEqual([])
      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'not on WhatsApp' })
    })

    it('does not send a WhatsApp that is still waiting: the cron sends it on its day', async () => {
      seedWhatsapp({})

      await act(EMAIL_ONLY_RESEND)

      expect(world.whatsapps).toEqual([])
      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: null })
    })

    // The list's "Reenviar" asks first (resendQuestion), then does send again.
    it('is not what the list\'s "Reenviar" does: that one messages the recipient again', async () => {
      seedWhatsapp({ whatsapp_sent_at: SENT, whatsapp_delivered_at: DELIVERED })

      await act({ action: 'resend' })

      expect(world.whatsapps.map((w) => w.phone)).toEqual(['50766123456'])
      expect(order().whatsapp_delivered_at).toBeNull()
    })
  })

  // Where the delivery migration has not run, the write that forgets "delivered"
  // is refused. That write is on its own, so the email is sent again all the same.
  it('still sends an email card again when the "delivered" mark cannot be cleared', async () => {
    seedShop(finishedOrder(), [issuedCard()])
    world.writesTaken = { gc_orders: [true, false] }

    const answer = await act({ action: 'resend' })

    expect(answer).toEqual({ status: 200, body: { ok: true } })
    expect(world.emails.some((mail) => mail.to === 'luis@example.com')).toBe(true)
    expect(order().email_sent_at).not.toBeNull()
  })
})
