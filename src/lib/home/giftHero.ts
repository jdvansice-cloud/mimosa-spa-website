// Which gift season the homepage hero shows, if any. The owner picks a
// campaign in the shop admin ("Campaña de temporada"); each campaign has its
// own season, so one left selected after its day never shows a stale date.

export type GiftSeason = 'dic8' | 'navidad' | 'feb14'

// Panama has no daylight saving time: always UTC-5.
const PANAMA_OFFSET_MS = -5 * 60 * 60 * 1000

/** Month × 100 + day of the calendar day in Panama: 8 Dec → 1208. */
function panamaMonthDay(now: Date): number {
  const local = new Date(now.getTime() + PANAMA_OFFSET_MS)
  return (local.getUTCMonth() + 1) * 100 + local.getUTCDate()
}

const between = (md: number, from: number, to: number) => md >= from && md <= to

/**
 * The season to show, or null for today's booking hero.
 * - `dic8` (Día de la Madre): 15 Oct to 8 Dec, then it shows as Navidad to 25 Dec.
 * - `navidad`: 15 Oct to 25 Dec.
 * - `feb14` (San Valentín): 2 Jan to 14 Feb.
 * A closed shop, no campaign, an unknown one, or a day outside the season: null.
 */
export function giftHeroSeason(input: {
  shopOpen: boolean
  occasion: string | null | undefined
  now: Date
}): GiftSeason | null {
  if (!input.shopOpen) return null
  const md = panamaMonthDay(input.now)
  switch (input.occasion) {
    case 'dic8':
      if (between(md, 1015, 1208)) return 'dic8'
      return between(md, 1209, 1225) ? 'navidad' : null
    case 'navidad':
      return between(md, 1015, 1225) ? 'navidad' : null
    case 'feb14':
      return between(md, 102, 214) ? 'feb14' : null
    default:
      return null
  }
}

/**
 * What the homepage shows first: the gift hero for a season, or null for
 * today's booking hero. The gift hero needs the shop launched in code, open in
 * the admin and able to take payments, and, where cards are paid through the
 * bag, the bag's online payment switched on; a shop that cannot sell is never
 * advertised.
 */
export async function homeGiftHero(input: {
  /** FEATURES.giftShop */
  launched: boolean
  /** "Tienda activa" in the shop admin. */
  shopEnabled: boolean
  /** The payment gateway is configured. */
  paymentsReady: boolean
  /** FEATURES.bag: cards are paid through the bag's checkout. */
  bag: boolean
  /** The bag's online payment switch. Asked only when a gift hero would otherwise show. */
  checkoutEnabled: () => Promise<boolean>
  /** "Campaña de temporada" in the shop admin. */
  occasion: string | null | undefined
  /** Treatment gift cards are on sale. */
  treatmentCards: boolean
  now: Date
}): Promise<{ season: GiftSeason; treatments: boolean } | null> {
  const season = giftHeroSeason({
    shopOpen: input.launched && input.shopEnabled && input.paymentsReady,
    occasion: input.occasion,
    now: input.now,
  })
  if (!season) return null
  if (input.bag && !(await input.checkoutEnabled())) return null
  return { season, treatments: input.treatmentCards }
}
