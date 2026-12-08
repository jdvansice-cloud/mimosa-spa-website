import type { PictureSource } from '@/lib/giftshop/giftPicture'
import { expiryDate } from '@/lib/giftshop/validity'

// What the shop's preview picture shows while the buyer is still typing: the
// same PictureSource the finished gift page draws, with no code yet and a
// placeholder in each name the buyer has left empty. Pure, so it is tested
// without a page.

const PLACEHOLDERS = {
  es: { recipient: 'Nombre de quien recibe', sender: 'Tu nombre' },
  en: { recipient: "Recipient's name", sender: 'Your name' },
} as const

export function previewSource(args: {
  recipientName: string
  fromName: string
  message: string
  treatmentNames: string[] | null
  amountCents: number
  /** false for a card of built treatments, which never prints an amount (the server's print_amount) */
  printAmount?: boolean
  validityMonths: unknown
  now: Date
  locale: 'es' | 'en'
}): PictureSource {
  const ph = PLACEHOLDERS[args.locale]
  return {
    recipientName: args.recipientName.trim() || ph.recipient,
    // A certificate has no De row until a name is typed; the gift card's note shows a placeholder.
    senderName: args.fromName.trim() || (args.treatmentNames ? '' : ph.sender),
    treatmentNames: args.treatmentNames,
    amountCents: args.amountCents,
    printAmount: args.printAmount ?? true,
    message: args.message.trim() || null,
    code: null,
    validUntil: expiryDate(args.now, args.validityMonths).toISOString(),
  }
}
