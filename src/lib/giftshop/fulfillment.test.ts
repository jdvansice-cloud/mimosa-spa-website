import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { resetWorld, world } from '@/lib/testing/orderPipelineWorld'
import { finishedOrder, issuedCard, seedShop as seed, shopOrder } from '@/lib/testing/giftShopOrder'

// The real gift card engine on an order of the standalone shop. Only what
// leaves the process is replaced (database, Mindbody, mail): see
// lib/testing/orderPipelineWorld.ts.
//
// When the shop's settings cannot be read, a step that depends on a setting
// must not go ahead on the closed-shop defaults: a card issued that way is in
// the wrong serial series and branch for good, and its staff notice never goes
// out. It waits for the cron instead.
//
// When the order itself cannot be read, or a failed Mindbody sale is tried
// again, the order must not end up finished and waiting for a sale that no
// run will post, and the sale must not be posted twice.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
// Nothing is in the data cache: every call for the settings reads the database.
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example' }))

import { deliverOrder, fulfillOrder } from './fulfillment'

// The world fails one read per entry: more entries than any run reads.
const settingsCannotBeRead = () => {
  world.failedReads = Array.from({ length: 50 }, () => 'gc_shop_settings')
}
const settingsCanBeRead = () => {
  world.failedReads = []
}

const order = () => world.tables.gc_orders[0]
const emails = () => world.emails.map((e) => `${e.kind} to ${e.to}`)

// A paid order that has its card and still waits for its sale: what the cron's
// run of a paid order finds after a run that stopped before the sale. The run
// posts the sale and finishes the order. Its emails are marked as sent, so the
// tests that use it see the sale step alone. (The same waiting sale on an order
// that is already finished is not posted: see further down.)
const paidAndWaitingForItsSale = (over: Record<string, unknown> = {}) =>
  finishedOrder({ status: 'paid', fulfilled_at: null, mindbody_status: 'pending', mindbody_registered_at: null, ...over })

beforeEach(() => {
  resetWorld()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('a paid order whose card is not issued yet, when the shop settings cannot be read', () => {
  it('is not issued: no serial is taken, nothing is sold or sent, and the order stays paid for the cron', async () => {
    seed(shopOrder())
    settingsCannotBeRead()

    await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.serials).toBe(0)
    expect(world.tables.gift_cards).toEqual([])
    expect(world.giftCardSaleBranches).toEqual([])
    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null, mindbody_status: 'pending', receipt_sent_at: null })
  })

  it('is issued in the shop’s own series and branch, with its staff notice, when the cron runs it again', async () => {
    seed(shopOrder())
    settingsCannotBeRead()
    await fulfillOrder('gc1').catch(() => {})
    settingsCanBeRead()

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.tables.gift_cards[0]).toMatchObject({
      serial: 'MW-000001',
      gift_card_serial_config_id: 'cfg-online',
      mindbody_location_id: 2,
    })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'registered' })
  })
})

// A catalogue item may set how long its card is valid (Privilege cards differ by
// tier); an item that sets nothing gives a card valid for a year. "Sets nothing"
// is an answer the catalogue gives. A read the database did not answer is not:
// a card issued on it would carry a year for good, whatever its item says.
describe('a paid order for a card whose catalogue item sets its own validity, when the catalogue cannot be read', () => {
  const NOW = new Date('2026-12-04T15:00:00.000Z')
  const sixMonthItem = () => {
    world.tables.gc_catalog_items = [
      { id: 'cat1', kind: 'monetary', mindbody_giftcard_id: 555, mindbody_layout_id: null, validity_months: 6 },
    ]
  }
  // The first read of the catalogue in a run is the card step's.
  const theCatalogueCannotBeRead = () => {
    world.failedReads = ['gc_catalog_items']
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is not issued: no serial is taken, nothing is sold or sent, and the order stays paid for the cron', async () => {
    seed(shopOrder())
    sixMonthItem()
    theCatalogueCannotBeRead()

    await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.serials).toBe(0)
    expect(world.tables.gift_cards).toEqual([])
    expect(world.giftCardSaleBranches).toEqual([])
    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null, mindbody_status: 'pending', receipt_sent_at: null })
  })

  it('is issued with its item’s six months when the cron runs it again', async () => {
    seed(shopOrder())
    sixMonthItem()
    theCatalogueCannotBeRead()
    await fulfillOrder('gc1').catch(() => {})

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.tables.gift_cards[0]).toMatchObject({ serial: 'MW-000001', expires_at: '2027-06-04T15:00:00.000Z' })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'registered' })
  })

  it('is issued for a year when its item was read and sets no validity', async () => {
    seed(shopOrder())

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards[0]).toMatchObject({ serial: 'MW-000001', expires_at: '2027-12-04T15:00:00.000Z' })
    expect(order()).toMatchObject({ status: 'fulfilled' })
  })
})

// The card is made first and then noted on the order. A run that went on after
// that note was lost sold a card the order knew nothing about, and the next run
// made the order a second card, with a new serial and a second sale.
describe('a paid order, when its new card cannot be recorded on the order', () => {
  // The run's first write to the order is the card's id.
  const theCardCannotBeRecorded = () => {
    world.writesTaken = { gc_orders: [false] }
  }
  const logged = () => vi.mocked(console.error).mock.calls.map((call) => call.map(String).join(' ')).join('\n')

  it('stops there: nothing is sold in Mindbody, nothing is sent, and the order stays paid for the cron', async () => {
    seed(shopOrder())
    theCardCannotBeRecorded()

    await expect(fulfillOrder('gc1')).rejects.toThrow('could not be recorded on order GC261204-A1B2C3')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null, mindbody_status: 'pending', receipt_sent_at: null })
  })

  it('says so in the log, with the order, the card and what the database answered', async () => {
    seed(shopOrder())
    theCardCannotBeRecorded()

    await fulfillOrder('gc1').catch(() => {})

    expect(logged()).toContain('GC261204-A1B2C3')
    expect(logged()).toContain('MW-000001')
    expect(logged()).toContain('the database did not take the write')
  })

  it('gives the order that same card on the next run: no second card, no second serial, one sale', async () => {
    seed(shopOrder())
    theCardCannotBeRecorded()
    await fulfillOrder('gc1').catch(() => {})

    await fulfillOrder('gc1')

    expect(world.serials).toBe(1)
    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.tables.gift_cards[0]).toMatchObject({ serial: 'MW-000001', gift_card_serial_config_id: 'cfg-online' })
    expect(order()).toMatchObject({
      status: 'fulfilled',
      gift_card_id: world.tables.gift_cards[0].id,
      mindbody_status: 'registered',
    })
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it('stops again, and still makes no second card, while the card still cannot be recorded', async () => {
    seed(shopOrder())
    theCardCannotBeRecorded()
    await fulfillOrder('gc1').catch(() => {})
    theCardCannotBeRecorded()

    await expect(fulfillOrder('gc1')).rejects.toThrow('could not be recorded on order GC261204-A1B2C3')

    expect(world.serials).toBe(1)
    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null })
  })

  it('makes no second card either when the next run cannot see whether the first one made a card', async () => {
    seed(shopOrder())
    theCardCannotBeRecorded()
    await fulfillOrder('gc1').catch(() => {})
    world.failedReads = ['gift_cards']

    await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.serials).toBe(1)
    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', gift_card_id: null })
  })
})

// A purchase that meets an active bonus rule earns its buyer a bonus card, and
// the buyer's receipt is where they are told about it. The receipt goes once,
// in the step right after: so a run either knows the order's bonus by then
// (a card, or none), or it stops before the emails and the cron runs it again.
describe('a paid order that earns a bonus card', () => {
  const aBonusRule = (over: Record<string, unknown> = {}) => {
    world.tables.bonus_rules = [{
      id: 'rule1', name: 'Compra $100+ → Bonus $25', is_active: true, min_total_cents: 10000,
      bonus_cents: 2500, validity_days: 90, starts_at: null, ends_at: null, ...over,
    }]
  }
  const bonusCards = () => world.tables.bonus_cards ?? []
  const receipt = () => world.emails.find((e) => e.kind === 'purchase' && e.to === 'ana@example.com')
  const THE_EMAILS = ['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example']

  it('gets one, recorded on the order and named in the buyer’s receipt', async () => {
    seed(shopOrder())
    aBonusRule()

    await fulfillOrder('gc1')

    expect(bonusCards()).toHaveLength(1)
    expect(bonusCards()[0]).toMatchObject({ kind: 'promo', amount_cents: 2500, source_order_id: 'gc1', owner_email: 'ana@example.com' })
    expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: bonusCards()[0].id })
    expect(receipt()?.html).toContain(bonusCards()[0].serial)
  })

  it('gets none, and is finished, when the rules were read and none applies to it', async () => {
    seed(shopOrder())
    aBonusRule({ min_total_cents: 15000 })

    await fulfillOrder('gc1')

    expect(bonusCards()).toEqual([])
    expect(emails()).toEqual(THE_EMAILS)
    expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: null })
  })

  // The table refuses a bonus card worth nothing, on every run.
  it('gets none, and is finished, when the rule that applies grants nothing', async () => {
    seed(shopOrder())
    aBonusRule({ bonus_cents: 0 })

    await fulfillOrder('gc1')

    expect(bonusCards()).toEqual([])
    expect(emails()).toEqual(THE_EMAILS)
    expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: null })
  })

  describe('when the bonus card cannot be recorded on the order', () => {
    // A first run writes to its order: the card's id, the sale, then the bonus card's id.
    const theBonusCardCannotBeRecorded = () => {
      world.writesTaken = { gc_orders: [true, true, false] }
    }

    it('stops before the emails: the order stays paid for the cron, with its card sold once', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeRecorded()

      await expect(fulfillOrder('gc1')).rejects.toThrow('could not be recorded on order GC261204-A1B2C3')

      expect(world.emails).toEqual([])
      expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
      expect(order()).toMatchObject({ status: 'paid', mindbody_status: 'registered', bonus_card_id: null, receipt_sent_at: null })
    })

    it('gives the order that same bonus card on the next run: no second one, and the receipt names it', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeRecorded()
      await fulfillOrder('gc1').catch(() => {})

      await fulfillOrder('gc1')

      expect(bonusCards()).toHaveLength(1)
      expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: bonusCards()[0].id })
      expect(emails()).toEqual(THE_EMAILS)
      expect(receipt()?.html).toContain(bonusCards()[0].serial)
      expect(world.tables.gift_cards).toHaveLength(1)
      expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    })

    it('finds that bonus card on the next run even when the rule has ended since', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeRecorded()
      await fulfillOrder('gc1').catch(() => {})
      world.tables.bonus_rules = []

      await fulfillOrder('gc1')

      expect(bonusCards()).toHaveLength(1)
      expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: bonusCards()[0].id })
    })

    it('makes no second bonus card when the next run cannot see whether the first one made one', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeRecorded()
      await fulfillOrder('gc1').catch(() => {})
      world.failedReads = ['bonus_cards']

      await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

      expect(bonusCards()).toHaveLength(1)
      expect(world.emails).toEqual([])
      expect(order()).toMatchObject({ status: 'paid', bonus_card_id: null })
    })
  })

  describe('when the bonus rules cannot be read', () => {
    const theRulesCannotBeRead = () => {
      world.failedReads = ['bonus_rules']
    }

    // "No rule applies" is an answer. A read that was not answered used to be
    // taken for it: the order was finished with no bonus, and nothing looks at
    // a finished order's bonus again.
    it('is not finished without its bonus: the run fails before the emails and the order stays paid for the cron', async () => {
      seed(shopOrder())
      aBonusRule()
      theRulesCannotBeRead()

      await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

      expect(bonusCards()).toEqual([])
      expect(world.emails).toEqual([])
      expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
      expect(order()).toMatchObject({ status: 'paid', mindbody_status: 'registered', bonus_card_id: null })
    })

    it('gets its bonus card from the next run, in time for the receipt to name it, with no second card or sale', async () => {
      seed(shopOrder())
      aBonusRule()
      theRulesCannotBeRead()
      await fulfillOrder('gc1').catch(() => {})

      await fulfillOrder('gc1')

      expect(bonusCards()).toHaveLength(1)
      expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: bonusCards()[0].id })
      expect(emails()).toEqual(THE_EMAILS)
      expect(receipt()?.html).toContain(bonusCards()[0].serial)
      expect(world.tables.gift_cards).toHaveLength(1)
      expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    })

    // The one order that must not stay paid: its sale is in Mindbody and not on
    // the order, and the cron posts the waiting sale of a paid order. (The cron
    // itself is run on this case in api/cron/giftcard-orders/route.test.ts.)
    it('is finished all the same when its Mindbody sale could not be recorded either, and the run says what is missing', async () => {
      seed(shopOrder())
      aBonusRule()
      // The run's writes to its order: the card's id, then the outcome of the sale.
      world.writesTaken = { gc_orders: [true, false] }
      theRulesCannotBeRead()

      const failure = await fulfillOrder('gc1').then(() => null, (e: Error) => e)

      expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'pending', bonus_card_id: null })
      expect(world.emails).toEqual([])
      expect(failure?.message).toContain('its Mindbody sale is not on the order')
      expect(failure?.message).toContain('the bonus rules could not be read')
    })
  })

  describe('when the bonus card cannot be read for the receipt', () => {
    // A first run reads the bonus cards twice as one row: the look for a card
    // already issued for the order (there is none), then the read for the receipt.
    const theBonusCardCannotBeReadForTheReceipt = () => {
      world.rowReadsAnswered = { bonus_cards: [true, false] }
    }

    // The receipt used to go out without a word about the bonus card, and it goes once.
    it('sends nothing: the run fails before the first email and the order stays paid for the cron', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeReadForTheReceipt()

      await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not answer')

      expect(world.emails).toEqual([])
      expect(bonusCards()).toHaveLength(1)
      expect(order()).toMatchObject({
        status: 'paid', bonus_card_id: bonusCards()[0].id, email_sent_at: null, receipt_sent_at: null,
      })
    })

    it('gets every email once from the next run, with the bonus card named in the receipt', async () => {
      seed(shopOrder())
      aBonusRule()
      theBonusCardCannotBeReadForTheReceipt()
      await fulfillOrder('gc1').catch(() => {})

      await fulfillOrder('gc1')

      expect(emails()).toEqual(THE_EMAILS)
      expect(receipt()?.html).toContain(bonusCards()[0].serial)
      expect(bonusCards()).toHaveLength(1)
      expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
      expect(order()).toMatchObject({ status: 'fulfilled' })
    })
  })

  describe('when the bonus card cannot be saved', () => {
    it('is not finished without its bonus, and gets exactly one from the next run', async () => {
      seed(shopOrder())
      aBonusRule()
      world.writesTaken = { bonus_cards: [false] }

      await expect(fulfillOrder('gc1')).rejects.toThrow('the database did not take the write')
      expect(world.emails).toEqual([])
      expect(order()).toMatchObject({ status: 'paid', bonus_card_id: null })

      await fulfillOrder('gc1')

      expect(bonusCards()).toHaveLength(1)
      expect(order()).toMatchObject({ status: 'fulfilled', bonus_card_id: bonusCards()[0].id })
      expect(emails()).toEqual(THE_EMAILS)
    })
  })
})

describe('a card already issued that is waiting for its Mindbody sale, when the shop settings cannot be read', () => {
  it('is not sold at branch 1: the sale is marked failed, which the cron retries', async () => {
    seed(paidAndWaitingForItsSale(), [issuedCard()])
    settingsCannotBeRead()

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1 })
    expect(order().mindbody_error).toContain('the database did not answer')
  })

  it('is sold at the shop’s branch when the cron retries it', async () => {
    seed(paidAndWaitingForItsSale(), [issuedCard()])
    settingsCannotBeRead()
    await fulfillOrder('gc1')
    settingsCanBeRead()

    // What the cron asks for on a failed sale.
    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 1 })
  })

  it('is sold at once at the branch its order names: that takes no setting', async () => {
    seed(paidAndWaitingForItsSale({ mindbody_location_id: 3 }), [issuedCard()])
    settingsCannotBeRead()

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 3 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 0 })
  })
})

// "Not mapped to a Mindbody product" is an answer the catalogue gives: the card
// stays the spa's own and the sale is skipped for good. A read the database did
// not answer says nothing about the mapping.
describe('a card already issued that is waiting for its Mindbody sale, when the catalogue cannot be read', () => {
  const waitingForItsSale = () => paidAndWaitingForItsSale()

  it('is not taken for a card with no Mindbody product: the sale is marked failed, which the cron retries', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gc_catalog_items']

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1 })
    expect(order().mindbody_error).toContain('the database did not answer')
  })

  it('is sold when the cron retries it', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gc_catalog_items']
    await fulfillOrder('gc1')

    // What the cron asks for on a failed sale.
    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 1 })
  })

  it('is failed again, with one more attempt counted, when the retry cannot read the catalogue either', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gc_catalog_items', 'gc_catalog_items']
    await fulfillOrder('gc1')

    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 2 })
  })
})

describe('a card already issued whose catalogue item was read and has no Mindbody product', () => {
  it('is not sold in Mindbody, and the order says why', async () => {
    seed(paidAndWaitingForItsSale(), [issuedCard()])
    world.tables.gc_catalog_items = [{ id: 'cat1', kind: 'monetary', mindbody_giftcard_id: null, mindbody_layout_id: null }]

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'skipped', mindbody_error: 'No Mindbody GC product mapped' })
  })
})

// The serial is what the sale is posted under: it is the number printed on the
// card and the one the front desk scans. A sale posted without it gets a number
// of Mindbody's own, and the customer holds a card Mindbody does not know.
describe('a card waiting for its Mindbody sale, when the card cannot be read for the sale', () => {
  const waitingForItsSale = () => paidAndWaitingForItsSale()

  it('is not sold without its serial: nothing is posted, and the sale is marked failed, which the cron retries', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gift_cards']

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1, mindbody_registered_at: null })
    expect(order().mindbody_error).toContain('the database did not answer')
  })

  it('is sold under its own serial when the cron retries it', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gift_cards']
    await fulfillOrder('gc1')

    // What the cron asks for on a failed sale.
    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_attempts: 1 })
  })

  it('is failed again, with one more attempt counted, when the retry cannot read the card either', async () => {
    seed(waitingForItsSale(), [issuedCard()])
    world.failedReads = ['gift_cards']
    await fulfillOrder('gc1')
    world.failedReads = ['gift_cards']

    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 2 })
  })

  // A first run reads the card twice before its emails: the look for a card
  // already made for the order (there is none), then the read for the sale.
  it('is still issued and mailed on a first run, with its sale left failed for the cron', async () => {
    seed(shopOrder())
    world.rowReadsAnswered = { gift_cards: [true, false] }

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.giftCardSaleBranches).toEqual([])
    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'failed', mindbody_attempts: 1 })
  })
})

describe('a paid order, when the database answers the first read of the order and not the next', () => {
  // The next read is the one for the emails.
  const runWithTheOrderUnreadableForItsEmails = () => {
    world.rowReadsAnswered = { gc_orders: [true, false] }
    return fulfillOrder('gc1')
  }
  const THE_EMAILS = ['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example']

  // The sale step used to read the order a second time, and to end without a
  // word when that read failed: the order went on to "fulfilled" still waiting
  // for its sale, which no run would post.
  it('is sold in Mindbody in that run', async () => {
    seed(shopOrder())

    await runWithTheOrderUnreadableForItsEmails().catch(() => {})

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered' })
  })

  // The emails step used to end without a word too: the order was finished with
  // no gift email and no receipt, and no pass of the cron sends those for an
  // order that is finished and not scheduled.
  it('is not finished with nothing sent: the run fails and the order stays paid for the cron', async () => {
    seed(shopOrder())

    await expect(runWithTheOrderUnreadableForItsEmails()).rejects.toThrow('the database did not answer')

    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ status: 'paid', fulfilled_at: null, email_sent_at: null, receipt_sent_at: null })
  })

  it('gets every email once, and no second card or sale, from the runs after it', async () => {
    seed(shopOrder())
    await runWithTheOrderUnreadableForItsEmails().catch(() => {})

    // The cron runs a paid order again; the second run here is one too many.
    await fulfillOrder('gc1')
    await fulfillOrder('gc1')

    expect(emails()).toEqual(THE_EMAILS)
    expect(world.tables.gift_cards).toHaveLength(1)
    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MW-000001', locationId: 2 }])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'registered' })
  })

  it('gets its receipt from the next run and keeps its gift for the chosen date, when the gift is scheduled', async () => {
    seed(shopOrder({ scheduled_send_at: '2099-01-01T15:00:00.000Z' }))
    await runWithTheOrderUnreadableForItsEmails().catch(() => {})

    await fulfillOrder('gc1')

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order()).toMatchObject({ status: 'fulfilled', email_sent_at: null })
  })
})

// A waiting sale is posted by the run that finishes its order. On a finished
// order "waiting" no longer means "not posted yet": a run began the sale and
// never wrote how it ended (it was killed, or the write was lost), or another
// run took a failed sale a moment ago and is posting it right now. Mindbody may
// have the sale either way, and there is no proven way to ask it. The cron
// reports such an order and posts nothing; neither does any run of the engine,
// whoever starts it (the admin list may still show the sale as failed).
describe('a finished order whose Mindbody sale is still waiting', () => {
  const saleOutcomeUnknown = () =>
    finishedOrder({ mindbody_status: 'pending', mindbody_attempts: 1, mindbody_registered_at: null })

  it('is not posted by a retry of the sale', async () => {
    seed(saleOutcomeUnknown(), [issuedCard()])

    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'pending', mindbody_attempts: 1 })
  })

  it('is not posted by a plain run of the order either', async () => {
    seed(saleOutcomeUnknown(), [issuedCard()])

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ status: 'fulfilled', mindbody_status: 'pending', mindbody_attempts: 1 })
  })

  // Nothing is asked of Mindbody at all: not the buyer's client, not the payment methods.
  it('asks Mindbody for nothing', async () => {
    seed(saleOutcomeUnknown(), [issuedCard()])

    await fulfillOrder('gc1', undefined, { retryFailedSale: true })

    expect(world.calls.filter((call) => call.startsWith('mindbody:'))).toEqual([])
  })
})

// The cron tries a failed sale again every ten minutes, and staff can ask for
// it from the admin list: sometimes both at once, or from a page that still
// shows a sale as failed after the cron has posted it.
describe('a card whose Mindbody sale failed, when the sale is tried again', () => {
  const failedSale = () =>
    finishedOrder({
      mindbody_status: 'failed',
      mindbody_error: 'Mindbody API error: 500 - Internal Server Error',
      mindbody_attempts: 1,
      mindbody_registered_at: null,
    })
  const tryTheSaleAgain = () => fulfillOrder('gc1', undefined, { retryFailedSale: true })

  it('is posted, and the order says so', async () => {
    seed(failedSale(), [issuedCard()])

    await tryTheSaleAgain()

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered', mindbody_error: null, mindbody_attempts: 1 })
  })

  it('is posted once when two runs try it at the same moment', async () => {
    seed(failedSale(), [issuedCard()])

    await Promise.all([tryTheSaleAgain(), tryTheSaleAgain()])

    expect(world.giftCardSaleBranches).toEqual([{ serial: 'MO000042', locationId: 2 }])
    expect(order()).toMatchObject({ mindbody_status: 'registered' })
  })

  it('is not posted again when the order turns out to be sold already', async () => {
    seed(finishedOrder(), [issuedCard()])

    await tryTheSaleAgain()

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'registered' })
  })

  it('is failed again, with one more attempt counted, when Mindbody still refuses', async () => {
    seed(failedSale(), [issuedCard()])
    world.clientSearchFailures = 1

    await tryTheSaleAgain()

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 2 })
  })

  it('is left as it is by a run that was not asked to try it again', async () => {
    seed(failedSale(), [issuedCard()])

    await fulfillOrder('gc1')

    expect(world.giftCardSaleBranches).toEqual([])
    expect(order()).toMatchObject({ mindbody_status: 'failed', mindbody_attempts: 1 })
  })
})

// "Nothing to send" is what an order with no card answers. A read the database
// did not answer says nothing: a pass that took it for "nothing to send" told
// its caller the delivery was done.
describe('sending an issued card’s emails when the order or its card cannot be read', () => {
  const emailsOwed = () => seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
  const unreadable = [
    ['the order', 'gc_orders'],
    ['the card', 'gift_cards'],
  ]

  it.each(unreadable)('fails, with nothing sent and nothing marked as sent, when %s cannot be read', async (_what, table) => {
    emailsOwed()
    world.failedReads = [table]

    await expect(deliverOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ email_sent_at: null, receipt_sent_at: null })
  })

  it.each(unreadable)('sends the gift, the receipt and the staff notice on the next pass, after %s could not be read', async (_what, table) => {
    emailsOwed()
    world.failedReads = [table]
    await deliverOrder('gc1').catch(() => {})

    await deliverOrder('gc1')

    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it('still sends nothing, and does not fail, for an order that has no card yet', async () => {
    seed(shopOrder({ status: 'pending', paid_at: null }))

    await deliverOrder('gc1')

    expect(world.emails).toEqual([])
  })
})

describe('sending an issued card’s emails when the shop settings cannot be read', () => {
  // The staff notice goes out with the buyer's receipt, once, to an address kept in the settings.
  it('sends nothing and marks nothing as sent while the buyer’s receipt is still owed', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
    settingsCannotBeRead()

    await expect(deliverOrder('gc1')).rejects.toThrow('the database did not answer')

    expect(world.emails).toEqual([])
    expect(order()).toMatchObject({ email_sent_at: null, receipt_sent_at: null })
  })

  it('sends the gift, the receipt and the staff notice on the next pass', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
    settingsCannotBeRead()
    await deliverOrder('gc1').catch(() => {})
    settingsCanBeRead()

    await deliverOrder('gc1')

    expect(emails()).toEqual(['gift to luis@example.com', 'purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it('still sends a gift that is due when the receipt already went, and leaves its WhatsApp copy for the cron', async () => {
    seed(
      finishedOrder({
        email_sent_at: null,
        scheduled_send_at: '2026-12-04T16:00:00.000Z',
        delivery_whatsapp: true,
        recipient_phone: '50760000001',
      }),
      [issuedCard()]
    )
    settingsCannotBeRead()

    await deliverOrder('gc1')

    expect(emails()).toEqual(['gift to luis@example.com'])
    expect(order().email_sent_at).not.toBeNull()
    // Untouched, so the cron's WhatsApp pass still finds it.
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: null })
  })
})

// The card's WhatsApp message, once the owner turns the delivery on: one
// template for every card, with the recipient, the sender and the card's link.
// The emails of these orders already went, so only WhatsApp is left to do.
describe('an issued card that is delivered by WhatsApp', () => {
  const seedWhatsapp = (over: Record<string, unknown> = {}) => {
    seed(finishedOrder({ delivery_email: false, recipient_email: null, delivery_whatsapp: true, recipient_phone: '50766123456', ...over }), [issuedCard()])
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    world.watiConfigured = true
  }

  it('sends the recipient, the sender and the card, and marks the order as sent', async () => {
    seedWhatsapp()

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([{ phone: '50766123456', template: 'giftcard_entrega_b', secret: true, timeoutMs: 10_000, parameters: [
      { name: 'nombre', value: 'Luis' },
      { name: 'remitente', value: 'Ana Pérez' },
      { name: 'tarjeta', value: 'tok-card1' },
    ] }])
    expect(order().whatsapp_sent_at).not.toBeNull()
    expect(order().whatsapp_error).toBeNull()
    expect(emails()).toEqual([])
  })

  it('is not sent twice', async () => {
    seedWhatsapp()

    await deliverOrder('gc1')
    await deliverOrder('gc1')

    expect(world.whatsapps).toHaveLength(1)
  })

  it('sends nothing while the delivery is off', async () => {
    seedWhatsapp()
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = false

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: null })
  })

  it('keeps the reason when WATI refuses the message', async () => {
    seedWhatsapp()
    world.watiRefuses = true

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Template not found' })
    // The notice to the buyer, and the word to the spa: the reason is not the
    // number (see "when the message could not be sent").
    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  // WATI's word on the number when it takes a message is not what becomes of
  // the message: on 7 and 8 Dec 2026 it doubted two mobiles it had never
  // written to, both gifts arrived, and both buyers had been told they had not.
  it('counts a message WATI took as sent when WATI doubts the number, and tells the buyer nothing', async () => {
    seedWhatsapp()
    world.watiDoubtsNumber = true

    await deliverOrder('gc1')

    expect(world.whatsapps).toHaveLength(1)
    expect(order().whatsapp_sent_at).not.toBeNull()
    expect(order().whatsapp_error).toBeNull()
    expect(emails()).toEqual([])
  })

  it('does not send to a number no message can go to, and says why', async () => {
    seedWhatsapp({ recipient_phone: '50760000000' })

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'placeholder phone' })
  })

  it('does not send a card with no recipient name, and says why', async () => {
    seedWhatsapp({ recipient_name: '  ' })

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'no recipient name' })
  })

  it('sends a number from another country as it was written', async () => {
    seedWhatsapp({ recipient_phone: '13055551234' })

    await deliverOrder('gc1')

    expect(world.whatsapps.map((w) => w.phone)).toEqual(['13055551234'])
  })

  it('writes the names on one line', async () => {
    seedWhatsapp({ recipient_name: 'Luis\nAlberto', buyer_name: '' })

    await deliverOrder('gc1')

    expect(world.whatsapps[0].parameters.slice(0, 2)).toEqual([
      { name: 'nombre', value: 'Luis Alberto' },
      { name: 'remitente', value: 'Alguien especial' },
    ])
  })

  // The card's link is the card: whoever has it can show it at the spa. The
  // sender is told not to write the values to the server log.
  it('keeps the card\'s link out of the server log', async () => {
    seedWhatsapp()

    await deliverOrder('gc1')

    expect(world.whatsapps[0].secret).toBe(true)
  })

  // One automatic attempt per order: a pass that finds the reason of a failed
  // attempt on the order leaves it for staff ("Reenviar" clears the reason).
  it('does not try again by itself after a failed attempt', async () => {
    seedWhatsapp({ whatsapp_error: 'not on WhatsApp' })

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'not on WhatsApp' })
  })

  // The order is marked before the message leaves. A mark that could not be
  // written means no message: a message sent and not marked would be sent
  // again by every run of the cron, to the same person.
  // The mark is taken only on an order that keeps no failure. Another run's
  // attempt can fail between this run reading the order and marking it.
  it('sends nothing when another run kept a failure after this one read the order', async () => {
    seedWhatsapp({ delivery_email: true, recipient_email: 'luis@example.com', email_sent_at: null })
    world.whileSendingEmail = () => { order().whatsapp_error = 'Template not found' }

    await deliverOrder('gc1')

    expect(emails()).toContain('gift to luis@example.com')
    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'Template not found' })
  })

  it('sends nothing when the order could not be marked first', async () => {
    seedWhatsapp()
    world.writesTaken = { gc_orders: [false] }

    await deliverOrder('gc1')

    expect(world.whatsapps).toEqual([])
    expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: null })
  })

  it('sends one message when two runs deliver the same order at the same time', async () => {
    seedWhatsapp()

    await Promise.all([deliverOrder('gc1'), deliverOrder('gc1')])

    expect(world.whatsapps).toHaveLength(1)
    expect(order().whatsapp_sent_at).not.toBeNull()
  })

  // A delivery that fails is not silent: the buyer is told, once, with the
  // card's link and the button to send it themselves.
  describe('when the message could not be sent', () => {
    const NOTICE = 'No pudimos entregar tu Gift Card por WhatsApp'
    const notices = () => world.emails.filter((mail) => mail.subject === NOTICE)
    const ALERT = 'WhatsApp de Gift Card no enviado (GC261204-A1B2C3): revisar WATI'
    const alerts = () => world.emails.filter((mail) => mail.subject === ALERT)

    // A reason that is not the recipient's number is the spa's own (WATI's
    // session ended, Meta paused the template): every gift after it fails
    // too. The buyer is told, and so is the spa.
    it('tells the spa too when the reason is not the number', async () => {
      seedWhatsapp()
      world.watiRefuses = true

      await deliverOrder('gc1')

      expect(notices()).toHaveLength(1)
      expect(alerts().map((mail) => mail.to)).toEqual(['ventas@mimosa.example'])
      expect(alerts()[0].html).toContain('Template not found')
      expect(alerts()[0].html).not.toContain('tok-card1')
    })

    it('does not write to the spa when the number is the reason', async () => {
      seedWhatsapp({ recipient_phone: '50760000000' })

      await deliverOrder('gc1')

      expect(notices()).toHaveLength(1)
      expect(alerts()).toEqual([])
    })

    it('keeps a send WATI never answered as a failure, and tells the buyer and the spa', async () => {
      seedWhatsapp()
      world.watiSilent = true

      await deliverOrder('gc1')

      expect(order()).toMatchObject({ whatsapp_sent_at: null, whatsapp_error: 'WATI did not answer' })
      expect(notices()).toHaveLength(1)
      expect(alerts()).toHaveLength(1)
    })

    it('tells the buyer, with the card and a way to send it themselves', async () => {
      seedWhatsapp()
      world.watiRefuses = true

      await deliverOrder('gc1')

      expect(notices()).toHaveLength(1)
      expect(notices()[0]).toMatchObject({ to: 'ana@example.com', kind: 'purchase' })
      expect(notices()[0].html).toContain('href="https://mimosa.example/gift/tok-card1"')
      expect(notices()[0].html).toContain('href="https://wa.me/?text=')
      expect(notices()[0].html).toContain('para Luis al +50766123456')
      expect(order().whatsapp_failure_notified_at).not.toBeNull()
    })

    it('tells the buyer of a purchase made in English in English', async () => {
      seedWhatsapp({ locale: 'en' })
      world.watiRefuses = true

      await deliverOrder('gc1')

      expect(world.emails.filter((mail) => mail.to === 'ana@example.com').map((mail) => mail.subject))
        .toEqual(["We couldn't deliver your Gift Card by WhatsApp"])
    })

    it('tells the buyer once, whatever runs after', async () => {
      seedWhatsapp()
      world.watiRefuses = true

      await deliverOrder('gc1')
      await deliverOrder('gc1')

      expect(notices()).toHaveLength(1)
    })

    it('tells no one when the message was sent', async () => {
      seedWhatsapp()

      await deliverOrder('gc1')

      expect(world.emails).toEqual([])
      expect(order().whatsapp_failure_notified_at).toBeNull()
    })

    it('leaves the notice for a later run when the mail service refuses it', async () => {
      seedWhatsapp()
      world.watiRefuses = true
      world.refusedEmailsTo = ['ana@example.com']

      await deliverOrder('gc1')

      expect(order()).toMatchObject({ whatsapp_error: 'Template not found', whatsapp_failure_notified_at: null })
    })

    it('never fails the delivery over a notice that could not be sent', async () => {
      seedWhatsapp()
      world.watiRefuses = true
      world.throwingEmailsTo = ['ana@example.com']

      await expect(deliverOrder('gc1')).resolves.toBeUndefined()

      expect(order()).toMatchObject({ whatsapp_error: 'Template not found', whatsapp_failure_notified_at: null })
    })

    // The notice is marked on the order before it goes: a mark the database
    // did not take means no email, where an email sent and never marked would
    // go again on every run.
    it('sends no notice when the order could not be marked first', async () => {
      seedWhatsapp()
      world.watiRefuses = true
      // The mark of the WhatsApp and the reason are taken; the mark of the notice is not.
      world.writesTaken = { gc_orders: [true, true, false] }

      await deliverOrder('gc1')

      // Nothing to the buyer (the spa is still told: the reason is not the number).
      expect(world.emails.filter((mail) => mail.to === 'ana@example.com')).toEqual([])
      expect(order()).toMatchObject({ whatsapp_error: 'Template not found', whatsapp_failure_notified_at: null })
    })
  })
})

// The standalone shop: a physical card picked up at a spa. The buyer's receipt
// names the spa and still carries the card's link; staff are told where it is
// collected; the spa gets its own notice when it has an address. That notice,
// or the read of the spa, failing never fails the delivery.
describe('the emails of a standalone order picked up at a spa', () => {
  const pickupOrder = () =>
    finishedOrder({
      email_sent_at: null, receipt_sent_at: null,
      recipient_email: null, delivery_email: false, pickup_config_id: 'cfg-cde',
    })
  const seedPickup = (spa: Record<string, unknown> = {}) => {
    seed(pickupOrder(), [issuedCard()])
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true, pickup_notify_email: 'cde@mimosa.example', ...spa },
    ]
  }
  const mail = (to: string) => world.emails.find((e) => e.to === to)!

  it('sends no gift email, the receipt with the spa and the link, the staff notice and the spa notice', async () => {
    seedPickup()

    await deliverOrder('gc1')

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example', 'purchase to cde@mimosa.example'])
    const receipt = mail('ana@example.com').html
    expect(receipt).toContain('Para recoger en Costa del Este: te avisaremos por correo cuando esté lista.')
    expect(receipt).toContain('https://mimosa.example/gift/tok-card1')
    expect(mail('ventas@mimosa.example').html).toContain('Para recoger en Costa del Este')
    expect(mail('cde@mimosa.example').subject).toBe('Para recoger en Costa del Este: 1 gift card · GC261204-A1B2C3')
    expect(order().receipt_sent_at).not.toBeNull()
  })

  it('writes the recipient and the buyer into the staff notice as text, not markup', async () => {
    seed(finishedOrder({
      email_sent_at: null, receipt_sent_at: null, recipient_email: null, delivery_email: false,
      pickup_config_id: 'cfg-cde', recipient_name: 'Luis <b>Gómez</b>', buyer_email: 'ana<i>@example.com',
    }), [issuedCard()])
    world.tables.gift_card_serial_config = [
      { id: 'cfg-cde', location_name: 'Costa del Este', is_active: true, pickup_notify_email: null },
    ]

    await deliverOrder('gc1')

    const staff = mail('ventas@mimosa.example').html
    expect(staff).toContain('Destinatario: Luis &lt;b&gt;Gómez&lt;/b&gt;')
    expect(staff).toContain('Comprador: ana&lt;i&gt;@example.com')
    expect(staff).not.toMatch(/<b>|<i>/)
  })

  it('sends no spa notice when the spa has no address', async () => {
    seedPickup({ pickup_notify_email: null })
    await deliverOrder('gc1')
    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it.each([
    ['refused', () => { world.refusedEmailsTo = ['cde@mimosa.example'] }],
    ['unreachable', () => { world.throwingEmailsTo = ['cde@mimosa.example'] }],
  ])('does not fail when the spa notice is %s', async (_how, failIt) => {
    seedPickup()
    failIt()

    await expect(deliverOrder('gc1')).resolves.toBeUndefined()

    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
    expect(order().receipt_sent_at).not.toBeNull()
  })

  it('still sends the receipt, naming "el spa", when the spa cannot be read', async () => {
    seedPickup()
    world.failedReads = ['gift_card_serial_config']

    await deliverOrder('gc1')

    expect(mail('ana@example.com').html).toContain('Para recoger en el spa')
    expect(emails()).toEqual(['purchase to ana@example.com', 'purchase to ventas@mimosa.example'])
  })

  it('reads no spa for an order that is not picked up', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null }), [issuedCard()])
    world.failedReads = Array.from({ length: 20 }, () => 'gift_card_serial_config')
    await deliverOrder('gc1')
    expect(world.failedReads).toHaveLength(20)
  })
})

// "De parte de": the recipient reads the name typed for it; the buyer's receipt,
// the staff notice and the card's own buyer_name keep the buyer.
describe('an order with a "De parte de" name', () => {
  const html = (to: string) => world.emails.find((e) => e.to === to)!
  const subject = (to: string) => html(to).subject

  it('puts that name in the recipient\'s gift email, and the buyer in the receipt and the staff notice', async () => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null, from_name: 'Carmen y Carla' }), [issuedCard()])

    await deliverOrder('gc1')

    expect(subject('luis@example.com')).toContain('Carmen y Carla')
    expect(subject('luis@example.com')).not.toContain('Ana Pérez')
    expect(html('luis@example.com').html).toContain('Carmen y Carla')
    expect(html('luis@example.com').html).not.toContain('Ana Pérez')
    // The staff notice names the buyer by address.
    expect(html('ana@example.com').html).toContain('Ana Pérez')
    expect(html('ventas@mimosa.example').html).toContain('ana@example.com')
    for (const to of ['ana@example.com', 'ventas@mimosa.example']) {
      expect(html(to).html).not.toContain('Carmen y Carla')
    }
  })

  it('puts that name in the WhatsApp text', async () => {
    seed(finishedOrder({ delivery_email: false, recipient_email: null, delivery_whatsapp: true, recipient_phone: '50766123456', from_name: 'Carmen y Carla' }), [issuedCard()])
    world.tables.gc_shop_settings[0].whatsapp_delivery_enabled = true
    world.watiConfigured = true

    await deliverOrder('gc1')

    expect(world.whatsapps[0].parameters).toContainEqual({ name: 'remitente', value: 'Carmen y Carla' })
  })

  it('keeps the buyer on the card it issues', async () => {
    seed(shopOrder({ from_name: 'Carmen y Carla' }))

    await fulfillOrder('gc1')

    expect(world.tables.gift_cards[0]).toMatchObject({ buyer_name: 'Ana Pérez' })
    expect(subject('luis@example.com')).toContain('Carmen y Carla')
  })

  it.each([[null], ['   '], [undefined]])('is as before when the name is %j: the buyer is named', async (from) => {
    seed(finishedOrder({ email_sent_at: null, receipt_sent_at: null, from_name: from }), [issuedCard()])

    await deliverOrder('gc1')

    expect(subject('luis@example.com')).toContain('Ana Pérez')
  })
})
