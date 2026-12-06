import { formatTreatmentNames } from '@/lib/giftcards/treatments'

export interface CardFace {
  treatments: string | null
  showAmount: boolean
  showNote: boolean
}

/**
 * What the card page shows. A treatment card hides its amount (print_amount is
 * false) and says what it is worth instead; every card from before the flag
 * (true, null or missing) still shows its amount.
 */
export function cardFace(card: {
  gift_treatment_names?: string[] | null
  print_amount?: boolean | null
}): CardFace {
  const names = card.gift_treatment_names
  const treatments = names && names.length > 0 ? formatTreatmentNames(names) : null
  const showAmount = card.print_amount !== false
  return { treatments, showAmount, showNote: treatments !== null && !showAmount }
}
