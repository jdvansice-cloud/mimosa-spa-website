import { describe, it, expect } from 'vitest'
import { recipientGiftEmail } from './giftcard'

// Pins the recipient email as it was before the picture existed: without a
// picture address the HTML and subject must stay exactly the same.
const base = {
  recipientName: 'Gaby Cambefort',
  buyerName: 'Juan David Vansice',
  amountLabel: '$100',
  itemName: 'Gift Card $100',
  giftUrl: 'https://www.mimosaretreat.com/gift/abc12345',
}

const cases = {
  'amount es, no message': { ...base, locale: 'es', message: null },
  'amount es, message': { ...base, locale: 'es', message: 'Feliz cumpleaños <3' },
  'amount en, no message': { ...base, locale: 'en', message: null },
  'amount en, message': { ...base, locale: 'en', message: 'Happy birthday' },
  'treatments es, message': {
    ...base,
    locale: 'es',
    itemName: 'Gift Certificate',
    message: 'Disfruta',
    treatments: ['Masaje Relajante', 'Facial'],
    hideAmount: true,
  },
  'treatments en, no message': {
    ...base,
    locale: 'en',
    itemName: 'Gift Certificate',
    message: null,
    treatments: ['Relaxing Massage'],
    hideAmount: true,
  },
} as const

describe('recipient gift email without a picture', () => {
  for (const [name, data] of Object.entries(cases)) {
    it(`is unchanged: ${name}`, () => {
      const { subject, html } = recipientGiftEmail({ ...data, treatments: 'treatments' in data ? [...data.treatments] : undefined })
      expect({ subject, html }).toMatchSnapshot()
    })
  }
})
