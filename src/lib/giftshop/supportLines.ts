// What the desk that only looks at the online sales reads to answer a customer
// who calls about a purchase (lib/giftcards/onlineSalesAccess.ts, 'view').
// Pure, so the screens and their tests share it.

import type { OnlineSalesAccess } from '@/lib/giftcards/onlineSalesAccess'
import { whatsappState, type WhatsappStateRow } from './whatsappState'

/** One line under a card: `alert` when it tells of something that did not arrive. */
export interface SupportLine { label: string; text: string; alert: boolean }

export interface SupportCardRow extends WhatsappStateRow {
  created_at: string
  paid_at?: string | null
  buyer_name?: string | null
  buyer_email?: string | null
  buyer_phone?: string | null
  recipient_name?: string | null
  recipient_email?: string | null
  recipient_phone?: string | null
  email_sent_at?: string | null
  scheduled_send_at?: string | null
}

// The spa's own time, whatever the computer of the desk is set to.
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('es-PA', { timeZone: 'America/Panama', day: 'numeric', month: 'short', year: 'numeric' })
const dayAndTime = (iso: string) =>
  `${day(iso)}, ${new Date(iso).toLocaleTimeString('es-PA', { timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit' })}`

const contact = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ')

function emailState(o: SupportCardRow): string {
  if (o.email_sent_at) return `Correo enviado el ${dayAndTime(o.email_sent_at)}`
  const waitsForItsDay = !!o.scheduled_send_at && new Date(o.scheduled_send_at).getTime() > Date.now()
  return waitsForItsDay ? `Correo programado para el ${day(o.scheduled_send_at as string)}` : 'Correo sin enviar'
}

/**
 * Under a card of "Tarjetas online": when it was bought and paid, who bought
 * it, who it is for, and where and whether the gift was sent.
 */
export function cardSupportLines(o: SupportCardRow): SupportLine[] {
  const whatsapp = whatsappState(o)
  return [
    { label: 'Compra', text: dayAndTime(o.created_at), alert: false },
    { label: 'Pago', text: o.paid_at ? dayAndTime(o.paid_at) : 'Sin pago confirmado', alert: false },
    { label: 'Compró', text: contact(o.buyer_name, o.buyer_email, o.buyer_phone), alert: false },
    { label: 'Para', text: contact(o.recipient_name, o.recipient_email, o.recipient_phone), alert: false },
    { label: 'Entrega', text: contact(emailState(o), whatsapp?.title), alert: whatsapp?.failed === true },
  ]
}

/**
 * Whether "CDE" / "SFC" shows under an order of "Ventas online". For a card
 * bought alone it is only where the sale was recorded, which the desk that
 * only looks is not shown. With an appointment it is where the treatment is
 * given, which a customer asks about.
 */
export function showsOrderBranch(
  access: OnlineSalesAccess,
  order: { items: Array<{ appointment_start: string | null }> }
): boolean {
  return access !== 'view' || order.items.some((item) => !!item.appointment_start)
}
