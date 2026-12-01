// What the buyer paid with, for the receipt. Input is the structured
// "<selected_method>|<crd>|<brand>|<last-digits>" string the payment callback
// stores (older rows have three segments, or free text).

export interface PaymentSummary {
  /** 'Visa' | 'Mastercard' | 'American Express' | 'Yappy', or null when unknown. */
  brand: string | null
  /** Last four digits of the card, only when Tilopay reported them. */
  last4: string | null
}

export function paymentSummary(tilopayMethod: string | null | undefined): PaymentSummary {
  const raw = tilopayMethod ?? ''
  const low = raw.toLowerCase()
  const [method = '', crd = '', , lastDigits = ''] = raw.split('|')

  let brand: string | null = null
  if (low.includes('yappy') || /^0*18$/.test(method.trim())) brand = 'Yappy'
  else if (low.includes('amex') || low.includes('american')) brand = 'American Express'
  else if (low.includes('master')) brand = 'Mastercard'
  else if (low.includes('visa')) brand = 'Visa'
  else {
    const first = crd.replace(/\D/g, '').charAt(0)
    if (first === '3') brand = 'American Express'
    else if (first === '4') brand = 'Visa'
    else if (first === '5' || first === '2') brand = 'Mastercard'
  }

  // Prefer the explicit last-digits field; otherwise only trust a masked PAN
  // ("411111******1111"), never a bare run of digits that could be a BIN or an id.
  let last4: string | null = null
  const explicit = lastDigits.replace(/\D/g, '')
  if (explicit.length >= 4) last4 = explicit.slice(-4)
  else {
    const masked = crd.match(/[*xX•·]+\s*(\d{4})\s*$/)
    if (masked) last4 = masked[1]
  }
  return { brand, last4 }
}
