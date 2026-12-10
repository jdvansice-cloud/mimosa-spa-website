import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import {
  bookRoute, resetWorld, seedCardEngine, seedCardPurchase, seedMixedOrder, world,
} from '@/lib/testing/orderPipelineWorld'

// The thank-you page as the buyer gets it, from the redirect that sends them
// there: the real checkout callback, pipeline, gift card engine and page, with
// only what leaves the process replaced (lib/testing/orderPipelineWorld.ts).
// The buyer arrives BEFORE the cards exist, so the page has to read right then.
vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/orderPipelineWorld')).supabaseModule)
vi.mock('@/lib/booking/mindbody', async () => (await import('@/lib/testing/orderPipelineWorld')).mindbodyModule)
vi.mock('@/lib/payments/tilopay', async () => (await import('@/lib/testing/orderPipelineWorld')).tilopayModule)
vi.mock('@/lib/efactura/emit', async () => (await import('@/lib/testing/orderPipelineWorld')).efacturaModule)
vi.mock('@/lib/email/resend', async () => (await import('@/lib/testing/orderPipelineWorld')).emailModule)
vi.mock('@/lib/booking/wati', async () => (await import('@/lib/testing/orderPipelineWorld')).watiModule)
vi.mock('next/cache', async () => (await import('@/lib/testing/orderPipelineWorld')).nextCacheModule)
// The booking panel on, so its pieces render here too; one block below turns it off.
const flags = vi.hoisted(() => ({ bookingPanel: true }))
vi.mock('@/lib/nav', () => ({ SITE_URL: 'https://mimosa.example', FEATURES: flags }))

// `after` only runs inside a request Next is serving. Here it keeps the work,
// so a test can look at the page first and issue the cards when it chooses.
const afterTasks = vi.hoisted(() => [] as Array<() => unknown>)
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => {
    afterTasks.push(task)
  },
}))

// What only runs in a browser. The piece that makes the page ask for itself
// again leaves a mark the tests look for; its own timing is lib/reloadEvery.
vi.mock('@/components/checkout/RefreshWhilePreparing', async () => {
  const { createElement } = await import('react')
  return { RefreshWhilePreparing: () => createElement('meta', { name: 'reloads-itself' }) }
})
vi.mock('@/components/checkout/ClearBagOnMount', () => ({ ClearBagOnMount: () => null }))
vi.mock('@/components/checkout/BookingCompletedOnce', async () => {
  const { createElement } = await import('react')
  return { BookingCompletedOnce: () => createElement('meta', { name: 'booking-completed' }) }
})
// The appointment booked at the spa lives in the browser's storage: here it leaves a mark where it would show.
vi.mock('@/components/checkout/BookedSummary', async () => {
  const { createElement } = await import('react')
  return { BookedSummary: () => createElement('meta', { name: 'booked-summary' }) }
})
vi.mock('@/components/shared/WhatsAppBookingLink', () => ({ WhatsAppBookingLink: () => null }))
vi.mock('next/link', async () => {
  const { createElement } = await import('react')
  return {
    default: ({ href, children }: { href: string; children?: unknown }) => createElement('a', { href }, children as never),
  }
})

import { GET as checkoutCallback } from '@/app/api/checkout/callback/route'
import { signOrderNumber } from '@/lib/giftshop/sign'
import ThankYouPage from './page'

/** Tilopay sends the buyer back approved; answers where the buyer is sent next. */
const comeBack = async (): Promise<string> => {
  const url = new URL('https://mimosa.example/api/checkout/callback')
  const redirect = {
    order: 'MO-0004AB', code: '1', tpt: '6590904', auth: '123456', brand: 'Visa', 'last-digits': '4242',
    OrderHash: 'signed-by-tilopay',
  }
  for (const [name, value] of Object.entries(redirect)) url.searchParams.set(name, value)
  const res = await checkoutCallback(new NextRequest(url))
  return res.headers.get('location') ?? ''
}
/** What the callback left for after its response: issuing the cards and mailing. */
const afterTheResponse = async () => {
  for (const task of afterTasks.splice(0)) await task()
}

/** The page at that address, as text, with its links and whether it asks for itself again. */
const open = async (address: string) => {
  const url = new URL(address)
  const html = renderToStaticMarkup(
    await ThankYouPage({
      params: Promise.resolve({ locale: url.pathname.split('/')[1] }),
      searchParams: Promise.resolve({
        o: url.searchParams.get('o') ?? undefined,
        k: url.searchParams.get('k') ?? undefined,
      }),
    })
  )
  return {
    text: html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(),
    cardLinks: [...html.matchAll(/href="(\/gift\/[^"]+)"/g)].map((m) => m[1]),
    reloadsItself: html.includes('name="reloads-itself"'),
    bookingCompleted: html.includes('name="booking-completed"'),
    bookedSummary: html.includes('name="booked-summary"'),
  }
}
const signedLink = (locale = 'es') =>
  `https://mimosa.example/${locale}/checkout/gracias?o=MO-0004AB&k=${signOrderNumber('MO-0004AB')}`
const times = (text: string, phrase: string) => text.split(phrase).length - 1

const PREPARING = 'La estamos preparando: su enlace aparece aquí en unos segundos.'
const SLOW = 'Está tardando más de lo normal. Su enlace te llega con el comprobante por correo en unos minutos.'

let log: ReturnType<typeof vi.spyOn>
let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  resetWorld()
  afterTasks.length = 0
  vi.stubGlobal('fetch', bookRoute)
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  log.mockRestore()
  errors.mockRestore()
})

describe('the thank-you page of two gift cards, right after the payment', () => {
  beforeEach(() => seedCardPurchase(2))

  it('says the payment was received and the receipt is on its way, not sent', async () => {
    const page = await open(await comeBack())

    expect(page.text).toContain('¡Pago recibido!')
    expect(page.text).toContain('El comprobante llega a ana@example.com en unos minutos.')
    expect(page.text).not.toContain('Enviamos el comprobante')
  })

  it('counts no booking: gift cards only', async () => {
    const page = await open(await comeBack())

    expect(page.bookingCompleted).toBe(false)
  })

  it('lists both cards, numbered, as being prepared, with no link yet', async () => {
    const page = await open(await comeBack())

    expect(page.text).toContain('Gift card 1 de 2 · Gift Card $100')
    expect(page.text).toContain('Gift card 2 de 2 · Gift Card $100')
    expect(times(page.text, 'Luis recibirá su gift card por correo (luis@example.com) en los próximos minutos.')).toBe(2)
    expect(times(page.text, PREPARING)).toBe(2)
    expect(page.cardLinks).toEqual([])
  })

  it('asks for itself again, so the links appear without the buyer reloading', async () => {
    expect((await open(await comeBack())).reloadsItself).toBe(true)
  })

  it('reads in English for a buyer who bought in English', async () => {
    world.tables.orders[0].locale = 'en'

    const page = await open(await comeBack())

    expect(page.text).toContain('Payment received!')
    expect(page.text).toContain('Your receipt will reach ana@example.com in a few minutes.')
    expect(times(page.text, 'We are preparing it: its link will appear here in a few seconds.')).toBe(2)
  })
})

describe('the thank-you page of two gift cards, once they are issued', () => {
  beforeEach(() => seedCardPurchase(2))

  it('gives each card its link, says the receipt was sent and stops asking', async () => {
    const address = await comeBack()
    await afterTheResponse()

    const page = await open(address)

    expect(page.cardLinks).toHaveLength(2)
    expect(new Set(page.cardLinks).size).toBe(2)
    expect(page.text).toContain('Enviamos el comprobante a ana@example.com.')
    expect(page.text).not.toContain(PREPARING)
    expect(page.reloadsItself).toBe(false)
  })
})

// The run after the response died (Mindbody down, the server stopped). The
// cron finishes the purchase within minutes; the page must not promise
// "seconds" for ever, nor ask for ever.
describe('the thank-you page two minutes after the payment, with the cards still missing', () => {
  beforeEach(() => seedCardPurchase(2))

  it('says it is taking longer and where the cards will arrive, and stops asking', async () => {
    const address = await comeBack()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 121_000)

    const page = await open(address)

    expect(times(page.text, SLOW)).toBe(2)
    expect(page.reloadsItself).toBe(false)
  })
})

// The page asks the database again on every reload. One read that fails must
// not leave a paid buyer on "we are confirming your payment" for good.
describe('the thank-you page when the database does not answer one read', () => {
  beforeEach(() => seedCardPurchase(2))

  it('keeps asking when that happens while the cards are being issued', async () => {
    const address = await comeBack()
    world.failedReads = ['orders']

    expect((await open(address)).reloadsItself).toBe(true)
  })

  // The strictest case: a finished purchase opened later, where nothing else
  // would make the page ask again.
  it.each(['orders', 'order_items', 'gc_orders', 'gift_cards'])(
    'asks again after a failed read of %s, even for a purchase finished ten minutes ago',
    async (table) => {
      const address = await comeBack()
      await afterTheResponse()
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 600_000)
      expect((await open(address)).reloadsItself).toBe(false)

      world.failedReads = [table]

      expect((await open(address)).reloadsItself).toBe(true)
    }
  )

  it('reads right again on the next reload', async () => {
    const address = await comeBack()
    world.failedReads = ['orders']
    await open(address)

    const page = await open(address)

    expect(page.text).toContain('¡Pago recibido!')
    expect(times(page.text, PREPARING)).toBe(2)
  })
})

describe('the thank-you page for a link that is not signed', () => {
  beforeEach(() => seedCardPurchase(2))

  it('shows nothing of the order and does not ask again', async () => {
    await comeBack()

    const page = await open('https://mimosa.example/es/checkout/gracias?o=MO-0004AB&k=0000000000000000')

    expect(page.text).toContain('Estamos confirmando tu pago')
    expect(page.text).not.toContain('MO-0004AB')
    expect(page.text).not.toContain('ana@example.com')
    expect(page.reloadsItself).toBe(false)
  })
})

// Booked, but the hold on the card could not be captured: the order counts as
// paid for this page, yet no card is issued until staff sort the payment out.
describe('the thank-you page of a massage and a gift card whose charge did not go through', () => {
  it('does not promise the card in seconds, and does not ask again', async () => {
    seedMixedOrder({ status: 'booked', booked_at: '2026-12-02T20:31:05.000Z' }, { status: 'authorized' })
    seedCardEngine()

    const page = await open(signedLink())

    expect(page.text).not.toContain(PREPARING)
    expect(page.text).toContain(SLOW)
    expect(page.reloadsItself).toBe(false)
  })

  it('counts the booking, paid online (booking_completed)', async () => {
    seedMixedOrder({ status: 'booked', booked_at: '2026-12-02T20:31:05.000Z' }, { status: 'authorized' })
    seedCardEngine()

    const page = await open(signedLink())

    expect(page.bookingCompleted).toBe(true)
  })
})

// The booking panel off (as committed until launch): today's page, with no
// booked-at-the-spa box and no booking event.
describe('the thank-you page with the booking panel off', () => {
  beforeEach(() => {
    flags.bookingPanel = false
  })
  afterEach(() => {
    flags.bookingPanel = true
  })

  it("a paid massage and gift card: today's page, no booking box and no booking event", async () => {
    seedMixedOrder({ status: 'booked', booked_at: '2026-12-02T20:31:05.000Z' }, { status: 'authorized' })
    seedCardEngine()

    const page = await open(signedLink())

    expect(page.text).toContain('¡Pago recibido!')
    expect(page.text).toContain('Tu cita está confirmada — también la enviamos a tu WhatsApp.')
    expect(page.bookedSummary).toBe(false)
    expect(page.bookingCompleted).toBe(false)
  })

  it('a payment still confirming: no booking box either', async () => {
    seedCardPurchase(2)

    const page = await open('https://mimosa.example/es/checkout/gracias?o=MO-0004AB&k=0000000000000000')

    expect(page.text).toContain('Estamos confirmando tu pago')
    expect(page.bookedSummary).toBe(false)
  })
})

describe('the thank-you page with the booking panel on', () => {
  it('shows the booked-at-the-spa box above the gift cards when paid', async () => {
    seedCardPurchase(2)

    const page = await open(await comeBack())

    expect(page.text).toContain('¡Pago recibido!')
    expect(page.bookedSummary).toBe(true)
  })

  it('and while the payment is confirming (the appointment stands either way)', async () => {
    seedCardPurchase(2)

    const page = await open('https://mimosa.example/es/checkout/gracias?o=MO-0004AB&k=0000000000000000')

    expect(page.bookedSummary).toBe(true)
  })
})
