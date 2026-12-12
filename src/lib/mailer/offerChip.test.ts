import { describe, expect, it } from 'vitest'
import { offerChipLine } from './offerChip'

describe('offerChipLine', () => {
  it('an offer that holds: its name', () => {
    const ok = { ok: true, code: 'M7K2QX', offerName: '90 al precio de 60', promotionId: null }
    expect(offerChipLine(ok, false)).toEqual({ ok: true, text: 'Oferta: 90 al precio de 60' })
    expect(offerChipLine(ok, true)).toEqual({ ok: true, text: 'Offer: 90 al precio de 60' })
  })

  it('a Mon–Thu offer on a Friday: the weekday refusal, before confirming', () => {
    const friday = { ok: false, reason: 'weekday', weekdays: [1, 2, 3, 4] }
    expect(offerChipLine(friday, false)).toEqual({ ok: false, text: 'Tu oferta aplica de lunes a jueves. Elige otro día para usarla.' })
    expect(offerChipLine(friday, true)).toEqual({ ok: false, text: 'Your offer is valid Monday to Thursday. Pick another day to use it.' })
  })

  it('other refusals use their own line', () => {
    expect(offerChipLine({ ok: false, reason: 'used' }, false)?.text).toBe('Ya usaste esta oferta.')
    expect(offerChipLine({ ok: false, reason: 'expired' }, false)?.text).toBe('Esta oferta ya venció.')
    expect(offerChipLine({ ok: false, reason: 'not_found' }, false)?.text).toBe('Este código de oferta no es válido.')
    expect(offerChipLine({ ok: false, reason: 'weekday', weekdays: [1, 2] }, false)?.text).toBe('Tu oferta aplica los lunes y martes. Elige otro día para usarla.')
  })

  it('anything else shows nothing', () => {
    for (const answer of [null, undefined, 'x', [], {}, { error: 'unavailable' }, { ok: true }, { ok: true, offerName: '  ' }, { ok: false, reason: 'boom' }, { ok: false }]) {
      expect(offerChipLine(answer, false)).toBeNull()
    }
  })

  it('weekdays that are not day numbers are not used', () => {
    expect(offerChipLine({ ok: false, reason: 'weekday', weekdays: ['x'] }, false)?.text).toBe('Tu oferta aplica de lunes a jueves. Elige otro día para usarla.')
  })
})
