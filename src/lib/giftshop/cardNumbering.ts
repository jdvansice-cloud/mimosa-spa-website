// Telling the gift cards of one purchase apart. Two cards for the same person
// look like the same card sent twice unless each one says "1 de 2", "2 de 2".
// Pure (no I/O): shared by the receipt, the gift email and the thank-you page.

/** A card's place among several, counted from 1. */
export interface CardPosition {
  index: number
  total: number
  /**
   * Set when the cards counted together are for different people who share an
   * address: "you received 2 gift cards" would then be wrong for each of them.
   */
  mixed?: true
  /**
   * Set only when every card counted together is a gift certificate, so the
   * email may say "certificados"; absent, it keeps saying "gift cards".
   */
  allCertificates?: true
}

/** "Gift card 1 de 2" / "Gift card 1 of 2". */
export function positionLabel(p: CardPosition, locale: 'es' | 'en'): string {
  return locale === 'en' ? `Gift card ${p.index} of ${p.total}` : `Gift card ${p.index} de ${p.total}`
}

/**
 * The buyer's view: every card of the purchase is numbered. A single card is
 * not. `index0` is the card's place among the purchase's gift cards, from 0.
 */
export function positionInPurchase(index0: number, total: number): CardPosition | null {
  if (total < 2 || index0 < 0 || index0 >= total) return null
  return { index: index0 + 1, total }
}

/** What decides which cards reach one person together. */
export interface RecipientCard {
  recipientEmail?: string | null
  /** The day it is sent, when the buyer chose one; empty = at purchase. */
  sendDate?: string | null
  /** Who the card is for, as the buyer wrote it. */
  recipientName?: string | null
}

const sameMoment = (c: RecipientCard) =>
  `${(c.recipientEmail ?? '').trim().toLowerCase()}|${(c.sendDate ?? '').trim()}`

const person = (c: RecipientCard) => (c.recipientName ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The view of the person receiving them: only the cards of the purchase sent
 * to the same address on the same day are counted, since those are the emails
 * that land together. `cards` are the purchase's gift cards in order.
 */
export function positionForRecipient(cards: RecipientCard[], index0: number): CardPosition | null {
  const mine = cards[index0]
  if (!mine || !(mine.recipientEmail ?? '').trim()) return null
  const key = sameMoment(mine)
  const together = cards.map((c, i) => (sameMoment(c) === key ? i : -1)).filter((i) => i >= 0)
  const position = positionInPurchase(together.indexOf(index0), together.length)
  if (!position) return null
  const people = new Set(together.map((i) => person(cards[i])).filter(Boolean))
  return people.size > 1 ? { ...position, mixed: true } : position
}

/** A card's place (from 0) among its purchase's gift cards, read from `<order>-G<n>`. */
export function childIndex(childOrderNumber: string | null | undefined): number | null {
  const m = (childOrderNumber ?? '').match(/^MO-[0-9A-Z]+-G(\d+)$/i)
  return m ? Number(m[1]) - 1 : null
}
