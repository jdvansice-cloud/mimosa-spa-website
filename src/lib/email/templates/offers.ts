// Offer emails from the mailer (birthday gift, second visit, win-back) and the
// footer every marketing email carries. Spanish, tú, one button, no
// percentages. The owner reviews this copy before any flow is switched on.

import es from '@/messages/es.json'
import { peakDaysLabel } from '@/lib/bookingPanel/paymentChoices'
import type { MailerFlow } from '@/lib/mailer/types'
import { shell, button } from './booking'

const SITE = 'https://www.mimosaretreat.com'
const BUSINESS = 'Mimosa Spa Retreat'
const LOCATIONS = [es.home.locations.costaDelEste, es.home.locations.sanFrancisco]

const DARK = '#333333'
const CREAM = '#FDFAF5'
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export interface OfferEmailInput {
  /** Empty when the client has none on record: the email then greets without a name. */
  firstName: string
  offerName: string
  shortText: string
  code: string
  /** YYYY-MM-DD, the last day the gift can be used. */
  validUntil: string
  bookUrl: string
  unsubscribeUrl: string
  /** JavaScript getDay() values (0 = Sunday) the gift applies on; Monday to Thursday when not given. */
  weekdays?: number[]
}

type Email = { subject: string; html: string }

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const p = (html: string) =>
  `<p style="font-family:Arial,sans-serif;font-size:14px;color:#54514D;line-height:1.6;margin:0 0 14px;">${html}</p>`

/** "2027-01-11" → "11 de enero de 2027". */
function untilLabel(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  return `${d} de ${MONTHS[m - 1]} de ${y}`
}

/** "de lunes a jueves", "los martes y miércoles", or nothing when every day counts. */
function daysLabel(weekdays: number[]): string {
  const days = [...new Set(weekdays)].filter((d) => d >= 0 && d <= 6)
  if (days.length === 0 || days.length === 7) return ''
  if (days.length === 4 && [1, 2, 3, 4].every((d) => days.includes(d))) return 'de lunes a jueves'
  return `los ${peakDaysLabel(days, false)}`
}

export function offerBookUrl(i: { code: string; flow: MailerFlow; step: number; serviceId: number | null }): string {
  const url =
    `${SITE}/es/reservar?oferta=${encodeURIComponent(i.code)}` +
    `&utm_source=email&utm_medium=${i.flow}&utm_campaign=${i.flow}-${i.step}`
  return i.serviceId != null ? `${url}&serviceId=${i.serviceId}` : url
}

/**
 * Why the person gets the email, the business and both spas' addresses, and a
 * visible "Darme de baja". 'offers' for the offer emails (a recorded yes);
 * 'client' for the relationship emails every client gets.
 */
export function marketingFooter(unsubscribeUrl: string, reason: 'offers' | 'client' = 'offers'): string {
  const why =
    reason === 'client'
      ? `Recibes este correo porque eres cliente de ${BUSINESS}.`
      : `Recibes este correo porque aceptaste recibir ofertas de ${BUSINESS}.`
  const addresses = LOCATIONS.map((l) => `${esc(l.name)}: ${esc(l.address)}`).join(' · ')
  return `<div style="margin-top:26px;padding-top:14px;border-top:1px solid #eee;font-family:Arial,sans-serif;font-size:11px;color:#8B8680;line-height:1.6;text-align:center;">
    <p style="margin:0 0 6px;">${why}</p>
    <p style="margin:0 0 6px;">${BUSINESS} · ${addresses} · Panamá</p>
    <p style="margin:0;"><a href="${esc(unsubscribeUrl)}" style="color:#A68700;text-decoration:underline;">Darme de baja</a></p>
  </div>`
}

/** The gift: its name, its short text, the days and the last day, and the code. */
function offerBox(d: OfferEmailInput): string {
  const days = daysLabel(d.weekdays ?? [1, 2, 3, 4])
  const validity = days
    ? `Válido ${days}, hasta el ${untilLabel(d.validUntil)}.`
    : `Válido hasta el ${untilLabel(d.validUntil)}.`
  return `<div style="background:${CREAM};border:1px solid #F1E3B0;border-radius:12px;padding:18px 20px;margin:4px 0 18px;text-align:center;">
    <div style="font-family:Georgia,'Times New Roman',serif;font-size:19px;color:${DARK};margin:0 0 8px;">${esc(d.offerName)}</div>
    ${d.shortText.trim() ? `<div style="font-family:Arial,sans-serif;font-size:14px;color:#54514D;line-height:1.6;margin:0 0 10px;">${esc(d.shortText)}</div>` : ''}
    <div style="font-family:Arial,sans-serif;font-size:13px;color:#8B8680;line-height:1.6;">${validity}</div>
    <div style="font-family:Arial,sans-serif;font-size:12px;color:#8B8680;margin-top:6px;">Tu código: <b style="color:${DARK};letter-spacing:1px;">${esc(d.code)}</b></div>
  </div>`
}

/** Title, lines before the gift, the gift, the button and the footer. */
function offerEmail(subject: string, title: string, intro: string[], d: OfferEmailInput): Email {
  return {
    subject,
    html: shell(
      title,
      `${intro.map(p).join('\n      ')}
      ${offerBox(d)}
      ${p('Reserva con este botón y tu regalo queda anotado en tu cita.')}
      ${button('Reservar mi regalo', esc(d.bookUrl))}
      ${marketingFooter(d.unsubscribeUrl)}`
    ),
  }
}

/** The first name, trimmed (plain text: escape it for HTML); empty when there is none. */
const nameOf = (d: OfferEmailInput) => d.firstName.trim()

export function birthdayGiftEmail(d: OfferEmailInput): Email {
  const name = nameOf(d)
  return offerEmail(
    name ? `¡Feliz cumpleaños, ${name}! Tienes un regalo en Mimosa 🎁` : '¡Feliz cumpleaños! Tienes un regalo en Mimosa 🎁',
    name ? `¡Feliz cumpleaños, ${esc(name)}!` : '¡Feliz cumpleaños!',
    ['Todo el equipo de Mimosa te desea un día lleno de calma y cariño. Para celebrarte, te tenemos un regalo:'],
    d
  )
}

export function secondVisitEmail(d: OfferEmailInput, step: 1 | 2): Email {
  const name = nameOf(d)
  if (step === 2) {
    return offerEmail(
      name ? `${name}, tu regalo en Mimosa sigue esperándote` : 'Tu regalo en Mimosa sigue esperándote',
      'Tu regalo sigue aquí',
      [
        name ? `Hola, ${esc(name)}:` : 'Hola:',
        'Te recordamos que tienes un regalo para tu próxima visita a Mimosa:',
      ],
      d
    )
  }
  return offerEmail(
    name ? `${name}, tu próxima visita a Mimosa trae un regalo` : 'Tu próxima visita a Mimosa trae un regalo',
    'Gracias por visitarnos',
    [
      name ? `Hola, ${esc(name)}:` : 'Hola:',
      'Nos encantó recibirte en Mimosa. Para tu próxima visita te tenemos un regalo:',
    ],
    d
  )
}

/**
 * The email for a flow and step, as the sender sends it: second visit step 1
 * or 2; win-back step = its mark (60, 120 or 180). The admin's test email is
 * rendered here too, so it is the email the clients get.
 */
export function offerEmailFor(flow: MailerFlow, step: number, d: OfferEmailInput): Email {
  if (flow === 'birthday') return birthdayGiftEmail(d)
  if (flow === 'second_visit') return secondVisitEmail(d, step === 2 ? 2 : 1)
  return winbackEmail(d, step === 180 ? 180 : step === 120 ? 120 : 60)
}

export function winbackEmail(d: OfferEmailInput, mark: 60 | 120 | 180): Email {
  const name = nameOf(d)
  const hello = name ? `Hola, ${esc(name)}:` : 'Hola:'
  if (mark === 180) {
    return offerEmail(
      name ? `${name}, tu lugar en Mimosa te espera` : 'Tu lugar en Mimosa te espera',
      'Tu lugar te espera',
      [hello, 'Hace tiempo que no te vemos y nos encantaría recibirte otra vez. Este regalo es para ti:'],
      d
    )
  }
  if (mark === 120) {
    return offerEmail(
      name ? `${name}, un regalo para tu regreso a Mimosa` : 'Un regalo para tu regreso a Mimosa',
      'Es momento de una pausa',
      [hello, 'Sabemos que los días se llenan rápido. Regálate un momento para ti; te esperamos con un regalo:'],
      d
    )
  }
  return offerEmail(
    name ? `${name}, te extrañamos en Mimosa` : 'Te extrañamos en Mimosa',
    'Te extrañamos',
    [hello, 'Ha pasado un tiempo desde tu última visita y queremos verte de nuevo. Te guardamos un regalo:'],
    d
  )
}
