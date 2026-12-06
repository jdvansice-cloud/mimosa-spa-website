// The buyer's receipt for an online purchase: one email per purchase with the
// payment authorization, every gift card bought, and for each card the links
// to view it or send it on. Not a fiscal invoice (gift cards are invoiced when
// they are used at the spa) and it says so.

import { shell, esc, GOLD, CREAM, DARK } from './giftcard'
import { positionLabel, type CardPosition } from '@/lib/giftshop/cardNumbering'

export interface ReceiptCardLine {
  kind: 'gift_card'
  name: string
  recipientName: string
  /** Card value, e.g. "$50". */
  valueLabel: string
  /** Discounted cards only, e.g. "Pagaste $80 (20% de descuento)". */
  paidLine?: string | null
  /** A treatment card only: what it holds, one entry per line, e.g. ["2× Masaje Relajante", "Facial Hidratante"]. */
  treatments?: string[] | null
  /** A treatment card only: the value put on it, e.g. "Valor de la gift card: $230.05". */
  valueLine?: string | null
  /** How and when it reaches the recipient, e.g. "Enviada por correo a ana@x.com". */
  deliveryLine: string
  serial?: string | null
  giftUrl?: string | null
  whatsappForwardUrl?: string | null
  /** This card's place among the purchase's cards; unset for a single card. */
  position?: CardPosition | null
}

export interface ReceiptServiceLine {
  kind: 'service'
  name: string
  /** e.g. the appointment date. */
  detail?: string | null
  amountLabel: string
}

export interface ReceiptPayment {
  /** e.g. "Visa terminada en 1234", "Tarjeta", "Gift card ····0003". */
  method: string
  amountLabel: string
  /** Card authorization code from the processor. */
  authorization?: string | null
  /** Processor transaction id. */
  transactionId?: string | null
}

export interface OrderReceiptData {
  locale: string
  orderNumber: string
  /** Purchase date and time, already formatted in Panama time. */
  dateLabel: string
  buyerName: string
  buyerEmail: string
  lines: Array<ReceiptCardLine | ReceiptServiceLine>
  /** Shown only when a discount or tax makes it differ from the total. */
  subtotalLabel?: string | null
  /** e.g. "−$10.00 (MAMA20)". */
  discountLabel?: string | null
  taxLabel?: string | null
  totalLabel: string
  payments: ReceiptPayment[]
  bonusLabels?: string[]
}

/** Escape for an HTML attribute value (the shell's esc() leaves quotes alone). */
function attr(s: string): string {
  return esc(s).replace(/"/g, '&quot;')
}

const MUTED = '#8B8680'
const SOFT = '#5c6157'
const RULE = '#f1ebe0'

function row(label: string, value: string, strong = false): string {
  return `<tr>
    <td style="padding:6px 0;color:${MUTED};font-size:14px">${label}</td>
    <td style="padding:6px 0;text-align:right;font-size:14px${strong ? ';font-weight:bold' : ''}">${value}</td>
  </tr>`
}

function cardBlock(c: ReceiptCardLine, en: boolean): string {
  const buttons = [
    c.giftUrl
      ? `<a href="${attr(c.giftUrl)}" style="display:inline-block;background:${GOLD};color:${DARK};font-weight:bold;text-decoration:none;padding:10px 20px;border-radius:999px;font-size:13px;margin:0 8px 8px 0">${en ? 'View gift card' : 'Ver gift card'}</a>`
      : '',
    c.whatsappForwardUrl
      ? `<a href="${attr(c.whatsappForwardUrl)}" style="display:inline-block;border:2px solid #25D366;color:#128C7E;font-weight:bold;text-decoration:none;padding:8px 18px;border-radius:999px;font-size:13px;margin:0 0 8px 0">${en ? 'Send via WhatsApp' : 'Enviar por WhatsApp'}</a>`
      : '',
  ].join('')
  return `
  <div style="border:1px solid #eee5d8;border-radius:12px;padding:14px 16px;margin:0 0 12px">
    ${
      c.position
        ? `<div style="font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#a3701c;margin:0 0 6px">${positionLabel(c.position, en ? 'en' : 'es')}</div>`
        : ''
    }
    <table style="width:100%;border-collapse:collapse"><tr>
      <td style="font-size:15px;font-weight:bold;color:${DARK}">${esc(c.name)}</td>
      <td style="font-size:15px;font-weight:bold;color:${DARK};text-align:right;white-space:nowrap">${esc(c.valueLabel)}</td>
    </tr></table>
    <div style="font-size:13px;color:${SOFT};margin-top:4px">${en ? 'For' : 'Para'} <b>${esc(c.recipientName)}</b> · ${esc(c.deliveryLine)}</div>
    ${c.valueLine ? `<div style="font-size:13px;color:${SOFT};margin-top:6px"><b>${esc(c.valueLine)}</b></div>` : ''}
    ${
      c.treatments?.length
        ? `<div style="margin:6px 0 8px"><div style="font-size:13px;color:${MUTED}">${en ? 'Includes' : 'Incluye'}:</div>${c.treatments
            .map(t => `<div style="font-size:13px;color:${MUTED};margin-top:2px;padding-left:6px">• ${esc(t)}</div>`)
            .join('')}</div>`
        : ''
    }
    ${c.paidLine ? `<div style="font-size:13px;color:${SOFT};margin-top:2px">${esc(c.paidLine)}</div>` : ''}
    ${c.serial ? `<div style="font-size:12px;color:${MUTED};margin-top:2px">${en ? 'Code' : 'Código'} <span style="font-family:Menlo,Consolas,monospace">${esc(c.serial)}</span></div>` : ''}
    ${
      buttons
        ? `<div style="margin-top:12px">${buttons}</div>`
        : `<div style="font-size:12px;color:${MUTED};margin-top:10px">${en ? 'This card is being prepared; its link follows by email.' : 'Estamos preparando esta gift card; su enlace te llega por correo.'}</div>`
    }
  </div>`
}

function serviceBlock(s: ReceiptServiceLine): string {
  return `
  <div style="border:1px solid #eee5d8;border-radius:12px;padding:14px 16px;margin:0 0 12px">
    <table style="width:100%;border-collapse:collapse"><tr>
      <td style="font-size:15px;font-weight:bold;color:${DARK}">${esc(s.name)}</td>
      <td style="font-size:15px;font-weight:bold;color:${DARK};text-align:right;white-space:nowrap">${esc(s.amountLabel)}</td>
    </tr></table>
    ${s.detail ? `<div style="font-size:13px;color:${SOFT};margin-top:4px">${esc(s.detail)}</div>` : ''}
  </div>`
}

export function orderReceiptEmail(d: OrderReceiptData): { subject: string; html: string } {
  const en = d.locale === 'en'
  const cards = d.lines.filter((l): l is ReceiptCardLine => l.kind === 'gift_card')
  const subject = en
    ? `Your Mimosa Spa receipt (${d.orderNumber})`
    : `Recibo de tu compra en Mimosa Spa (${d.orderNumber})`

  const intro =
    cards.length === 1
      ? en
        ? `Your gift for <b>${esc(cards[0].recipientName)}</b> is confirmed. This is your receipt.`
        : `Tu regalo para <b>${esc(cards[0].recipientName)}</b> está confirmado. Este es tu recibo.`
      : en
        ? 'Your purchase is confirmed. This is your receipt.'
        : 'Tu compra está confirmada. Este es tu recibo.'

  const paymentRows = d.payments
    .map(p => {
      const extra = [
        p.authorization ? `${en ? 'Authorization' : 'Autorización'} <span style="font-family:Menlo,Consolas,monospace">${esc(p.authorization)}</span>` : '',
        p.transactionId ? `${en ? 'Transaction' : 'Transacción'} <span style="font-family:Menlo,Consolas,monospace">${esc(p.transactionId)}</span>` : '',
      ].filter(Boolean).join(' · ')
      return `<tr>
        <td style="padding:6px 0;font-size:14px;color:${DARK}">${esc(p.method)}${extra ? `<div style="font-size:12px;color:${MUTED};margin-top:2px">${extra}</div>` : ''}</td>
        <td style="padding:6px 0;text-align:right;font-size:14px;vertical-align:top;white-space:nowrap">${esc(p.amountLabel)}</td>
      </tr>`
    })
    .join('')

  const html = shell(`
    <div style="padding:32px 28px">
      <h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 10px">
        ${en ? `Thank you, ${esc(d.buyerName)}!` : `¡Gracias, ${esc(d.buyerName)}!`}
      </h1>
      <p style="font-size:14px;color:${SOFT};margin:0 0 18px">${intro}</p>

      <table style="width:100%;border-collapse:collapse;margin:0 0 18px">
        ${row(en ? 'Order' : 'Pedido', `<span style="font-family:Menlo,Consolas,monospace">${esc(d.orderNumber)}</span>`)}
        ${row(en ? 'Date' : 'Fecha', esc(d.dateLabel))}
        ${row(en ? 'Buyer' : 'Comprador', esc(d.buyerEmail))}
      </table>

      <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${MUTED};margin:0 0 8px">
        ${en ? 'What you bought' : 'Tu compra'}
      </div>
      ${
        cards.length > 1
          ? `<p style="font-size:13px;color:${SOFT};margin:0 0 10px">${
              en
                ? `These are ${cards.length} separate gift cards: each one has its own code and its own link.`
                : `Son ${cards.length} gift cards distintas: cada una tiene su propio código y su propio enlace.`
            }</p>`
          : ''
      }
      ${d.lines.map(l => (l.kind === 'gift_card' ? cardBlock(l, en) : serviceBlock(l))).join('')}

      <table style="width:100%;border-collapse:collapse;margin:6px 0 18px;border-top:1px solid ${RULE}">
        ${d.subtotalLabel ? row('Subtotal', esc(d.subtotalLabel)) : ''}
        ${d.discountLabel ? row(en ? 'Discount' : 'Descuento', esc(d.discountLabel)) : ''}
        ${d.taxLabel ? row('ITBMS', esc(d.taxLabel)) : ''}
        ${row(en ? 'Total paid' : 'Total pagado', esc(d.totalLabel), true)}
      </table>

      ${
        d.payments.length > 0
          ? `<div style="background:${CREAM};border-radius:12px;padding:14px 16px;margin:0 0 18px">
        <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;color:${MUTED};margin:0 0 4px">
          ${en ? 'Payment · approved' : 'Pago · aprobado'}
        </div>
        <table style="width:100%;border-collapse:collapse">${paymentRows}</table>
      </div>`
          : ''
      }

      ${(d.bonusLabels ?? [])
        .map(b => `<div style="background:${CREAM};border:1px dashed ${GOLD};border-radius:10px;padding:14px;margin-bottom:18px;font-size:14px">🎉 ${esc(b)}</div>`)
        .join('')}

      <p style="font-size:12px;color:${MUTED};margin:0 0 6px">
        ${
          en
            ? 'This receipt is not a tax invoice. The electronic invoice is issued when the gift card is used at the spa.'
            : 'Este recibo no es una factura fiscal. La factura electrónica se emite cuando la gift card se usa en el spa.'
        }
      </p>
      <p style="font-size:12px;color:${MUTED};margin:0">
        ${
          en
            ? 'Questions about your purchase? Write to us on WhatsApp +507 6404-9464.'
            : '¿Dudas sobre tu compra? Escríbenos por WhatsApp al +507 6404-9464.'
        }
      </p>
    </div>`)
  return { subject, html }
}
