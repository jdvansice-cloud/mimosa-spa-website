// Inline-styled HTML emails for gift-card delivery (brand: gold/cream, serif display).

import { positionLabel, type CardPosition } from '@/lib/giftshop/cardNumbering'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import { isTreatmentCardName, TREATMENT_CARD_NOTE, TREATMENT_CARD_SUBJECT } from '@/lib/giftshop/treatmentCard'

export const GOLD = '#FCCF08'
export const CREAM = '#FDFAF5'
export const DARK = '#333333'

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function shell(inner: string): string {
  return `
  <div style="background:${CREAM};padding:32px 16px;font-family:Lato,Helvetica,Arial,sans-serif;color:${DARK}">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #eee5d8">
      <div style="background:${DARK};padding:20px;text-align:center">
        <span style="font-family:Georgia,'Times New Roman',serif;font-size:24px;color:${CREAM};letter-spacing:1px">Mimosa</span>
        <div style="font-size:10px;letter-spacing:3px;color:#cfc9bd;text-transform:uppercase">Spa Retreat</div>
      </div>
      ${inner}
      <div style="padding:18px;text-align:center;border-top:1px solid #f1ebe0;font-size:12px;color:#8B8680">
        Mimosa Spa Retreat · Costa del Este &amp; San Francisco · Ciudad de Panamá<br/>
        <a href="https://www.mimosaretreat.com" style="color:#a3701c">mimosaretreat.com</a>
      </div>
    </div>
  </div>`
}

interface GiftEmailData {
  locale: string
  recipientName: string
  buyerName: string
  amountLabel: string
  itemName: string
  message?: string | null
  giftUrl: string
  /**
   * Set when the same person gets several cards from one purchase, each in its
   * own email: this card's place among them, so they do not read as one card
   * sent twice.
   */
  position?: CardPosition | null
  /** A treatment card: its treatments are shown in place of the amount. */
  treatments?: string[] | null
  /**
   * A treatment card, said by the caller from the card's kind: the amount is
   * never shown, even if the treatments did not come through.
   */
  hideAmount?: boolean
  /**
   * The filled-in picture of the card (the gift page's /imagen address, absolute).
   * When set, the email opens with it, linked to the gift page; without it the
   * email is exactly what it was before the picture existed.
   */
  pictureUrl?: string | null
  /** What the picture says, for mail apps that do not load images. */
  pictureAlt?: string
  /**
   * The gift is a certificate (a card of treatments or of one experience), said
   * by the caller from the order's kind: the email then says "certificado de
   * regalo" where it would say "gift card". Absent, the email is as it always was.
   */
  certificate?: boolean
}

export function recipientGiftEmail(d: GiftEmailData): { subject: string; html: string } {
  const en = d.locale === 'en'
  // The card's name is part of the subject: two cards for the same person
  // would otherwise share one subject, and mail apps stack those as a single
  // conversation where the second card is easy to miss.
  // With several cards the subject also numbers this one ("1 de 2"): two
  // cards of the same name would share a subject otherwise.
  const pos = d.position && d.position.total > 1 ? d.position : null
  const numbered = pos ? (en ? ` (${pos.index} of ${pos.total})` : ` (${pos.index} de ${pos.total})`) : ''
  // A treatment card shows what it holds and a note, never a dollar figure.
  const treatments = d.treatments && d.treatments.length > 0 ? formatTreatmentNames(d.treatments) : null
  const lang = en ? 'en' : 'es'
  // The plain card name is long for a subject line; the promotion's own title stays as it is.
  const itemName =
    (treatments || d.hideAmount) && isTreatmentCardName(d.itemName) ? TREATMENT_CARD_SUBJECT[lang] : d.itemName
  const card = itemName.replace(/\s+/g, ' ').trim() + numbered
  const subject = en
    ? `${d.buyerName} sent you a Mimosa Spa gift: ${card} 🎁`
    : `${d.buyerName} te envió un regalo de Mimosa Spa: ${card} 🎁`
  // Cards for different people sharing one address: the address received
  // several, the person named on this card did not.
  // Several cards say "certificados" only when every one of them is a certificate.
  const allCerts = !!d.certificate && !!pos?.allCertificates
  const several = !pos
    ? ''
    : pos.mixed
      ? en
        ? `This address received ${pos.total} ${allCerts ? 'gift certificates' : 'gift cards'}. This is ${pos.index} of ${pos.total}, for ${esc(d.recipientName)}; each one arrives in its own email and has its own code.`
        : allCerts
          ? `A este correo llegaron ${pos.total} certificados de regalo. Este es el ${pos.index} de ${pos.total}, para ${esc(d.recipientName)}; cada uno llega en su propio correo y tiene su propio código.`
          : `A este correo llegaron ${pos.total} gift cards. Esta es la ${pos.index} de ${pos.total}, para ${esc(d.recipientName)}; cada una llega en su propio correo y tiene su propio código.`
      : en
        ? `You received ${pos.total} ${allCerts ? 'gift certificates' : 'gift cards'}. This is ${pos.index} of ${pos.total}; each one arrives in its own email and has its own code.`
        : allCerts
          ? `Recibiste ${pos.total} certificados de regalo. Este es el ${pos.index} de ${pos.total}; cada uno llega en su propio correo y tiene su propio código.`
          : `Recibiste ${pos.total} gift cards. Esta es la ${pos.index} de ${pos.total}; cada una llega en su propio correo y tiene su propio código.`
  // Inside attributes the quote has to be escaped too, which esc does not do.
  const attr = (s: string) => esc(s).replace(/"/g, '&quot;')
  const picture = d.pictureUrl
    ? `<div style="padding:16px 16px 0;text-align:center"><a href="${attr(d.giftUrl)}"><img src="${attr(d.pictureUrl)}" alt="${attr(d.pictureAlt ?? '')}" width="488" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:8px" /></a></div>`
    : ''
  const html = shell(`${picture}
    <div style="padding:32px 28px;text-align:center">
      <p style="font-size:14px;color:#8B8680;margin:0 0 6px">${
        en ? 'A gift for' : 'Un regalo para'
      }</p>
      <h1 style="font-family:Georgia,serif;font-size:26px;margin:0 0 18px">${esc(d.recipientName)}</h1>
      <div style="background:${CREAM};border:2px solid ${GOLD};border-radius:14px;padding:24px;margin-bottom:20px">
        ${
          pos
            ? `<div style="font-size:11px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#a3701c;margin-bottom:8px">${positionLabel(pos, en ? 'en' : 'es')}</div>`
            : ''
        }
        <div style="font-size:13px;color:#8B8680;margin-bottom:4px">${esc(itemName)}</div>
        ${
          treatments
            ? `<div style="font-family:Georgia,serif;font-size:20px;color:#a3701c">${esc(treatments)}</div>`
            : d.hideAmount
              ? ''
              : `<div style="font-family:Georgia,serif;font-size:34px;color:#a3701c">${esc(d.amountLabel)}</div>`
        }
      </div>
      ${treatments ? `<p style="font-size:13px;color:#5c6157;margin:-6px 0 20px">${esc(TREATMENT_CARD_NOTE[lang])}</p>` : ''}
      ${several ? `<p style="font-size:13px;color:#5c6157;margin:-6px 0 20px">${several}</p>` : ''}
      ${
        d.message
          ? `<p style="font-style:italic;color:#5c6157;margin:0 0 22px">“${esc(d.message)}”<br/><span style="font-style:normal;font-size:13px">— ${esc(d.buyerName)}</span></p>`
          : `<p style="color:#5c6157;margin:0 0 22px">— ${esc(d.buyerName)}</p>`
      }
      <a href="${d.giftUrl}" style="display:inline-block;background:${GOLD};color:${DARK};font-weight:bold;text-decoration:none;padding:14px 32px;border-radius:999px;font-size:15px">
        ${en ? (d.certificate ? 'View my gift certificate' : 'View my gift card') : d.certificate ? 'Ver mi certificado de regalo' : 'Ver mi gift card'}
      </a>
      <p style="font-size:12px;color:#8B8680;margin:20px 0 0">
        ${
          en
            ? d.certificate
              ? "Open your certificate to book online or via WhatsApp +507 6404-9464, and show your gift certificate's code when paying at the spa."
              : "Open your card to book online or via WhatsApp +507 6404-9464, and show your gift card's code when paying at the spa."
            : d.certificate
              ? 'Abre tu certificado de regalo, reserva en línea o por WhatsApp +507 6404-9464, y presenta el código de tu certificado de regalo al pagar en el spa.'
              : 'Abre tu gift card, reserva en línea o por WhatsApp +507 6404-9464, y presenta el código de tu gift card al pagar en el spa.'
        }
      </p>
    </div>`)
  return { subject, html }
}

/**
 * To the BUYER, when the WhatsApp that carried their gift could not be sent or
 * did not arrive (a number that is not on WhatsApp, a limit of Meta's). The
 * card is ready all the same: they get its link and the same "Enviar por
 * WhatsApp" button as on their receipt, to send it themselves. It names no
 * amount: the card page shows what the card holds.
 */
export function whatsappNotArrivedEmail(d: {
  locale: string
  buyerName: string | null
  recipientName: string
  /** Digits with the country code, as the message was sent; shown with a "+". */
  recipientPhone: string | null
  giftUrl: string
  /** The wa.me link that opens the buyer's own WhatsApp with the card's link written (giftshop/thankYou.ts). */
  forwardUrl: string
}): { subject: string; html: string } {
  const en = d.locale === 'en'
  const buyer = (d.buyerName ?? '').replace(/\s+/g, ' ').trim()
  const recipient = esc(d.recipientName.replace(/\s+/g, ' ').trim())
  const digits = (d.recipientPhone ?? '').replace(/\D/g, '')
  const number = digits ? `+${digits}` : ''
  const subject = en
    ? "We couldn't deliver your Gift Card by WhatsApp"
    : 'No pudimos entregar tu Gift Card por WhatsApp'
  const hello = en ? (buyer ? `Hi ${esc(buyer)},` : 'Hi,') : buyer ? `Hola ${esc(buyer)},` : 'Hola,'
  const what = en
    ? `We tried to send the Gift Card${recipient ? ` for ${recipient}` : ''} by WhatsApp${number ? ` to ${number}` : ''}, and the message did not arrive.`
    : `Intentamos enviar por WhatsApp la Gift Card${recipient ? ` para ${recipient}` : ''}${number ? ` al ${number}` : ''}, y el mensaje no llegó.`
  const ready = en
    ? 'The Gift Card is ready. You can send it yourself with this button, or copy its link.'
    : 'La Gift Card está lista. Puedes enviársela tú con este botón, o copiar su enlace.'
  const help = en
    ? 'If the number was not the right one, write to us on WhatsApp at +507 6404-9464 and we will help you.'
    : 'Si el número no era el correcto, escríbenos por WhatsApp al +507 6404-9464 y te ayudamos.'
  const html = shell(`
    <div style="padding:32px 28px;text-align:center">
      <h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 18px">${esc(subject)}</h1>
      <p style="color:#5c6157;margin:0 0 12px;text-align:left">${hello}</p>
      <p style="color:#5c6157;margin:0 0 12px;text-align:left">${what}</p>
      <p style="color:#5c6157;margin:0 0 24px;text-align:left">${ready}</p>
      <a href="${d.forwardUrl}" style="display:inline-block;background:${GOLD};color:${DARK};font-weight:bold;text-decoration:none;padding:14px 32px;border-radius:999px;font-size:15px">
        ${en ? 'Send by WhatsApp' : 'Enviar por WhatsApp'}
      </a>
      <p style="margin:16px 0 0">
        <a href="${d.giftUrl}" style="color:#a3701c;font-weight:bold;font-size:14px">${en ? 'View the Gift Card' : 'Ver la Gift Card'}</a>
      </p>
      <p style="font-size:12px;color:#8B8680;margin:14px 0 0;word-break:break-all">${esc(d.giftUrl)}</p>
      <p style="font-size:12px;color:#8B8680;margin:20px 0 0">${help}</p>
    </div>`)
  return { subject, html }
}
