import { describe, it, expect } from 'vitest'
import { buildAppointmentNotes, noteOffer } from './notes'

describe('buildAppointmentNotes', () => {
  it('base note only', () => {
    expect(buildAppointmentNotes({ isPromoService: false })).toBe('Reservado en línea')
  })
  it('promo service carries the promotion name, not the global discount', () => {
    expect(buildAppointmentNotes({ isPromoService: true, promotionName: 'Día Spa', globalDiscountPercent: 10 })).toBe('Reservado en línea | Promo: Día Spa')
  })
  it('non-promo service with a global discount', () => {
    expect(buildAppointmentNotes({ isPromoService: false, globalDiscountPercent: 10 })).toBe('Reservado en línea | Promo Online 10%')
  })
  it('custom notes then gift code, in that order', () => {
    expect(buildAppointmentNotes({ isPromoService: false, customNotes: 'Alergia a nueces', giftCode: 'MO000123' })).toBe('Reservado en línea | Alergia a nueces | Gift card: MO000123')
  })
})

describe('buildAppointmentNotes couples', () => {
  const c = { companionName: 'María', bookerFirstName: 'Juan' }
  it('booker seat', () => {
    expect(buildAppointmentNotes({ isPromoService: false, couples: { seat: 'booker', ...c } }))
      .toBe('Reservado en línea | Cita en pareja con María')
  })
  it('companion seat, couples part last', () => {
    expect(buildAppointmentNotes({ isPromoService: false, giftCode: 'MO000023', couples: { seat: 'companion', ...c } }))
      .toBe('Reservado en línea | Gift card: MO000023 | Acompañante: María · cita en pareja de Juan')
  })
  it('companion seat without booker name', () => {
    expect(buildAppointmentNotes({ isPromoService: false, couples: { seat: 'companion', companionName: 'María', bookerFirstName: '' } }))
      .toBe('Reservado en línea | Acompañante: María · cita en pareja')
  })
  it('unchanged without couples', () => {
    expect(buildAppointmentNotes({ isPromoService: false })).toBe('Reservado en línea')
  })
})

describe('buildAppointmentNotes email offer', () => {
  it('after the gift card, before the couples part', () => {
    expect(buildAppointmentNotes({ isPromoService: false, giftCode: 'MO000024', emailOffer: { name: '90 al precio de 60', code: 'M7K2QX' },
      couples: { seat: 'booker', companionName: 'Leo', bookerFirstName: 'Ana' } }))
      .toBe('Reservado en línea | Gift card: MO000024 | Oferta email: 90 al precio de 60 (M7K2QX) | Cita en pareja con Leo')
  })
  it('alone, after the promotion and custom notes', () => {
    expect(buildAppointmentNotes({ isPromoService: true, promotionName: 'Día Spa', customNotes: 'Alergia', emailOffer: { name: 'Masaje 20% menos', code: 'ARROCHA25' } }))
      .toBe('Reservado en línea | Promo: Día Spa | Alergia | Oferta email: Masaje 20% menos (ARROCHA25)')
  })
  it('none or null: unchanged', () => {
    expect(buildAppointmentNotes({ isPromoService: false, emailOffer: null })).toBe('Reservado en línea')
    expect(buildAppointmentNotes({ isPromoService: false, giftCode: 'MO000024' })).toBe('Reservado en línea | Gift card: MO000024')
  })
})

// The one reading of an email's offer for the note, by the reserve route (what
// it sends) and the book route (what it takes): a checked offer is never
// dropped for its name.
describe('noteOffer', () => {
  it('keeps a plain name and upper-cases the code', () => {
    expect(noteOffer('90 al precio de 60', 'm7k2qx')).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
  })
  it('collapses spaces and line breaks', () => {
    expect(noteOffer('  90 al\n precio   de 60 ', 'M7K2QX')).toEqual({ name: '90 al precio de 60', code: 'M7K2QX' })
  })
  it("writes the note's separator | as /", () => {
    expect(noteOffer('Masaje | Facial', 'M7K2QX')).toEqual({ name: 'Masaje / Facial', code: 'M7K2QX' })
  })
  it('80 characters are kept whole', () => {
    expect(noteOffer('x'.repeat(80), 'M7K2QX')?.name).toBe('x'.repeat(80))
  })
  it('a longer name is cut to 80 with …, never dropped', () => {
    const name = noteOffer('x'.repeat(85), 'M7K2QX')?.name
    expect(name).toBe(`${'x'.repeat(79)}…`)
    expect(Array.from(name ?? '')).toHaveLength(80)
  })
  it('no space before the … when the cut falls after a word', () => {
    expect(noteOffer(`${'a'.repeat(78)} bcdef`, 'M7K2QX')?.name).toBe(`${'a'.repeat(78)}…`)
  })
  it('counts an emoji as one character and never splits it', () => {
    const name = noteOffer(`${'x'.repeat(78)}🎁🎁🎁`, 'M7K2QX')?.name
    expect(name).toBe(`${'x'.repeat(78)}🎁…`)
  })
  it('null only for a name empty after cleaning or a code that is not an offer code', () => {
    for (const [name, code] of [['', 'M7K2QX'], ['   ', 'M7K2QX'], [42, 'M7K2QX'], [null, 'M7K2QX'], ['Oferta', 'abc'], ['Oferta', 'M7K2QX | x'], ['Oferta', undefined]]) {
      expect(noteOffer(name, code)).toBeNull()
    }
  })
})
