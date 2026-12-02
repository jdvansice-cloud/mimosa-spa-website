// One way to write dollar amounts across the shop, the bag, the checkout and
// the receipt, with digit grouping: Privilege cards run into the thousands.

const fmt = (cents: number, decimals: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`

/** "$1,350.00" — money in totals and payments. */
export function usd(cents: number): string {
  return fmt(cents, 2)
}

/** "$1,350" for whole amounts, "$53.50" otherwise — a card's value or price. */
export function usdWhole(cents: number): string {
  return fmt(cents, cents % 100 === 0 ? 0 : 2)
}
