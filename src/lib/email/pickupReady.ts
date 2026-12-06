// The email that tells a buyer their physical gift card is ready to be picked
// up at a spa: one per card, to the buyer (never the recipient), in the
// order's language.

import es from '@/messages/es.json'
import en from '@/messages/en.json'
import { sendEmail } from '@/lib/email/resend'
import { esc, shell, DARK } from '@/lib/email/templates/giftcard'

export interface PickupReadyEmailData {
  to: string
  buyerName: string | null
  branchName: string
  branchAddress: string | null
  branchHours: string | null
  orderNumber: string
  locale: string | null
}

// The site's own location texts, by Mindbody location id (1 = Costa del Este,
// 2 = San Francisco), so the address is not typed a second time.
const LOCATION_KEY: Record<number, 'costaDelEste' | 'sanFrancisco'> = { 1: 'costaDelEste', 2: 'sanFrancisco' }

// A stored time ("09:00:00", "20:00") the way the site's own hours read:
// "9:00 AM", "8:00 PM" (owner, 2026-12-06: no 24-hour times in this email).
// A setting that is missing or is not a time gives the usual hour instead.
const TIME = /^(\d{1,2}):(\d{2})/
const clock = (t: string | null | undefined, fallback: string): string => {
  const [, hh, mm] = TIME.exec(t || '') ?? (TIME.exec(fallback) as RegExpExecArray)
  const h = Number(hh) % 24
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

/** The spa's address (site texts) and the site's opening hours, in the buyer's language. */
export function pickupSpaDetails(
  mindbodyLocationId: number | null | undefined,
  locale: string | null,
  hours: { weekday_open?: string; weekday_close?: string; weekend_open?: string; weekend_close?: string },
): { address: string | null; hours: string } {
  const english = locale === 'en'
  const key = mindbodyLocationId != null ? LOCATION_KEY[mindbodyLocationId] : undefined
  const address = key ? (english ? en : es).home.locations[key].address : null
  const wd = clock(hours.weekday_open, '09:00')
  const wdc = clock(hours.weekday_close, '20:00')
  const we = clock(hours.weekend_open, '09:00')
  const wec = clock(hours.weekend_close, '18:00')
  return {
    address,
    hours: english
      ? `Monday to Friday, ${wd} to ${wdc} · Saturday and Sunday, ${we} to ${wec}`
      : `Lunes a viernes, ${wd} a ${wdc} · Sábado y domingo, ${we} a ${wec}`,
  }
}

export function pickupReadyEmail(d: Omit<PickupReadyEmailData, 'to'>): { subject: string; html: string } {
  const english = d.locale === 'en'
  const sede = d.branchName
  const name = d.buyerName?.trim()
  const line = (label: string, value: string) =>
    `<p style="margin:0 0 8px;font-size:15px"><strong>${esc(label)}:</strong> ${esc(value)}</p>`
  const t = english
    ? {
        subject: `Your gift card is ready for pick-up at ${sede}`,
        hello: name ? `Hello ${name},` : 'Hello,',
        body: `Your physical gift card is ready at ${sede}. You can pick it up whenever suits you.`,
        address: 'Address',
        hours: 'Hours',
        order: `When you arrive, mention your order number: ${d.orderNumber}.`,
        thanks: 'Thank you for choosing Mimosa.',
      }
    : {
        subject: `Tu gift card está lista para recoger en ${sede}`,
        hello: name ? `Hola ${name}:` : 'Hola:',
        body: `Tu gift card física ya está lista en ${sede}. Puedes pasar a recogerla cuando te quede bien.`,
        address: 'Dirección',
        hours: 'Horario',
        order: `Al llegar, menciona tu número de pedido: ${d.orderNumber}.`,
        thanks: 'Gracias por elegir Mimosa.',
      }
  const inner = `
      <div style="padding:28px 28px 8px;color:${DARK}">
        <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:22px;margin:0 0 16px">${esc(t.subject)}</h1>
        <p style="margin:0 0 12px;font-size:15px">${esc(t.hello)}</p>
        <p style="margin:0 0 16px;font-size:15px">${esc(t.body)}</p>
        ${d.branchAddress ? line(t.address, d.branchAddress) : ''}
        ${d.branchHours ? line(t.hours, d.branchHours) : ''}
        <p style="margin:16px 0 12px;font-size:15px">${esc(t.order)}</p>
        <p style="margin:0 0 20px;font-size:15px">${esc(t.thanks)}</p>
      </div>`
  return { subject: t.subject, html: shell(inner) }
}

/** Sends the ready email. Never throws: a failure answers `{ ok: false }`. */
export async function sendPickupReadyEmail(d: PickupReadyEmailData): Promise<{ ok: boolean; error?: string }> {
  try {
    const { subject, html } = pickupReadyEmail(d)
    return await sendEmail({ to: d.to, subject, html, kind: 'purchase' })
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'send failed' }
  }
}
