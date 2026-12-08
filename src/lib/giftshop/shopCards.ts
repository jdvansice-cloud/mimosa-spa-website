// The cards of the shop's first step (GiftShopClient).

/**
 * How many cards go in a row on a computer. Three or four across, whichever
 * leaves the last row fuller: three cards fill one row of three, and do not sit
 * in a row made for four with an empty place at the end. One or two cards take
 * half the row each.
 */
export function shopGridColumns(count: number): 2 | 3 | 4 {
  if (count <= 2) return 2
  const lastRow = (across: number) => (count % across || across) / across
  return lastRow(3) > lastRow(4) ? 3 : 4
}

// An amount at the end of a name: "$100", "- $50", "$ 1,000.00".
const AMOUNT_AT_END = /\s*[-–·:]?\s*\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*$/

/**
 * The name on a card, without the amount at its end when the card shows that
 * amount anyway: "Gift Card $100" above "Compra $100" says it twice. Any other
 * name, and an amount the card does not show, stay as the catalogue has them.
 */
export function cardCaption(name: string, shownCents: number[]): string {
  const found = AMOUNT_AT_END.exec(name)
  if (!found) return name
  const cents = Math.round(Number(found[1].replace(/,/g, '')) * 100)
  if (!shownCents.includes(cents)) return name
  return name.slice(0, found.index).trim() || name
}
