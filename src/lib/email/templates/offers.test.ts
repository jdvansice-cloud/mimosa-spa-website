import { describe, it, expect } from 'vitest'
import es from '@/messages/es.json'
import {
  birthdayGiftEmail,
  secondVisitEmail,
  winbackEmail,
  marketingFooter,
  offerBookUrl,
  type OfferEmailInput,
} from './offers'

// The three offer emails (birthday gift, second visit, win-back) and the
// footer every marketing email carries: why the person gets it, the business
// and both spas' addresses, and a visible "Darme de baja".

const UNSUB = 'https://www.mimosaretreat.com/es/baja?t=YW5hQGdtYWlsLmNvbQ.0123456789abcdef'
const ADDRESSES = [es.home.locations.costaDelEste.address, es.home.locations.sanFrancisco.address]

const input = (over: Partial<OfferEmailInput> = {}): OfferEmailInput => ({
  firstName: 'Ana',
  offerName: 'Masaje de 90 minutos al precio de 60',
  shortText: 'Reserva tu masaje relajante y quédate media hora más.',
  code: 'M7K2QX',
  validUntil: '2027-01-11',
  bookUrl: offerBookUrl({ code: 'M7K2QX', flow: 'birthday', step: 1, serviceId: null }),
  unsubscribeUrl: UNSUB,
  ...over,
})

const ALL = [
  ['birthday', (d: OfferEmailInput) => birthdayGiftEmail(d)],
  ['second visit, day 21', (d: OfferEmailInput) => secondVisitEmail(d, 1)],
  ['second visit, day 28', (d: OfferEmailInput) => secondVisitEmail(d, 2)],
  ['win-back 60', (d: OfferEmailInput) => winbackEmail(d, 60)],
  ['win-back 120', (d: OfferEmailInput) => winbackEmail(d, 120)],
  ['win-back 180', (d: OfferEmailInput) => winbackEmail(d, 180)],
] as const

describe('offerBookUrl', () => {
  it('opens the booking panel with the code and the flow and step for the numbers', () => {
    expect(offerBookUrl({ code: 'M7K2QX', flow: 'winback', step: 120, serviceId: null })).toBe(
      'https://www.mimosaretreat.com/es/reservar?oferta=M7K2QX&utm_source=email&utm_medium=winback&utm_campaign=winback-120'
    )
  })
  it('adds the treatment when the gift names one', () => {
    expect(offerBookUrl({ code: 'M7K2QX', flow: 'second_visit', step: 2, serviceId: 418 })).toBe(
      'https://www.mimosaretreat.com/es/reservar?oferta=M7K2QX&utm_source=email&utm_medium=second_visit&utm_campaign=second_visit-2&serviceId=418'
    )
  })
})

describe('marketingFooter', () => {
  it('says why, names the business, both addresses and carries "Darme de baja" to the link', () => {
    const html = marketingFooter(UNSUB)
    expect(html).toContain('Recibes este correo porque aceptaste recibir ofertas de Mimosa Spa Retreat.')
    expect(html).toContain('Mimosa Spa Retreat')
    for (const a of ADDRESSES) expect(html).toContain(a)
    expect(html).toMatch(new RegExp(`<a [^>]*href="${UNSUB.replace(/[.?]/g, '\\$&')}"[^>]*>Darme de baja</a>`))
  })
  it('gives the client reason for the lifecycle emails', () => {
    const html = marketingFooter(UNSUB, 'client')
    expect(html).toContain('Recibes este correo porque eres cliente de Mimosa Spa Retreat.')
    expect(html).not.toContain('aceptaste recibir ofertas')
    expect(html).toContain('Darme de baja')
  })
})

describe.each(ALL)('the %s email', (_name, make) => {
  it('carries the unsubscribe link, "Darme de baja", both addresses and the offer code in the button', () => {
    const { subject, html } = make(input())
    expect(subject.length).toBeGreaterThan(0)
    expect(html).toContain(UNSUB)
    expect(html).toContain('Darme de baja')
    for (const a of ADDRESSES) expect(html).toContain(a)
    expect(html).toContain('oferta=M7K2QX')
    expect(html).toContain('Recibes este correo porque aceptaste recibir ofertas de Mimosa Spa Retreat.')
  })
  it('shows the gift, its short text, the end date written out and Monday to Thursday', () => {
    const { html } = make(input())
    expect(html).toContain('Masaje de 90 minutos al precio de 60')
    expect(html).toContain('Reserva tu masaje relajante y quédate media hora más.')
    expect(html).toContain('11 de enero de 2027')
    expect(html).toContain('de lunes a jueves')
  })
  it('lists the days when the gift is not Monday to Thursday', () => {
    const { html } = make(input({ weekdays: [2, 3] }))
    expect(html).toContain('martes y miércoles')
    expect(html).not.toContain('de lunes a jueves')
  })
  it('has exactly one button and no percentages', () => {
    const { subject, html } = make(input())
    expect(html.match(/display:inline-block;background/g)).toHaveLength(1)
    expect(subject + html.replace(/<[^>]*>/g, ' ')).not.toMatch(/%/)
  })
  it('reads naturally without a first name', () => {
    const { subject, html } = make(input({ firstName: '' }))
    for (const text of [subject, html]) {
      expect(text).not.toMatch(/undefined|null/)
      expect(text).not.toMatch(/,\s*[!:]/) // "Hola, :" / "cumpleaños, !"
      expect(text).not.toMatch(/^\s*,/)
    }
    expect(subject).not.toMatch(/^[\s,]/) // no "<name>, …" left as ", …"
  })
  it('escapes a name typed with markup', () => {
    const { html } = make(input({ firstName: 'Ana <b>' }))
    expect(html).toContain('Ana &lt;b&gt;')
    expect(html).not.toContain('Ana <b>')
  })
})

describe('subjects', () => {
  it('the birthday subject carries the first name', () => {
    expect(birthdayGiftEmail(input()).subject).toContain('Ana')
  })
  it('the two second-visit emails and the three win-back marks read differently', () => {
    const subjects = [
      secondVisitEmail(input(), 1).subject,
      secondVisitEmail(input(), 2).subject,
      winbackEmail(input(), 60).subject,
      winbackEmail(input(), 120).subject,
      winbackEmail(input(), 180).subject,
    ]
    expect(new Set(subjects).size).toBe(5)
  })
})
