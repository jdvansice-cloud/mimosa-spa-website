import { describe, it, expect } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { reserveOutcome, reserveRequestBody } from './reserveOutcome'

describe('reserveOutcome', () => {
  it('200 with a number: booked', () =>
    expect(reserveOutcome(200, { success: true, confirmationNumber: 'MIM-ABC' })).toEqual({
      kind: 'booked',
      confirmationNumber: 'MIM-ABC',
    }))

  it('200 without a readable body is still booked (never offer to book again)', () => {
    expect(reserveOutcome(200, null)).toEqual({ kind: 'booked', confirmationNumber: '' })
    expect(reserveOutcome(200, { success: true, confirmationNumber: 42 })).toEqual({ kind: 'booked', confirmationNumber: '' })
  })

  it('401: sign in again', () =>
    expect(reserveOutcome(401, { error: 'Se requiere iniciar sesión para reservar', signIn: true })).toEqual({ kind: 'sign-in' }))

  // The reserve route turns the book route's 401 (its credential refused) into a 502.
  it('502 for a refused site credential: the error line, never the sign-in again', () =>
    expect(reserveOutcome(502, { error: 'No pudimos completar la reserva. Intenta de nuevo.' })).toEqual({
      kind: 'error',
      message: 'No pudimos completar la reserva. Intenta de nuevo.',
    }))

  it('a 401 that is not the session check (no signIn flag): an error, not a sign-in loop', () => {
    expect(reserveOutcome(401, { error: 'Se requiere iniciar sesión para reservar' })).toEqual({
      kind: 'error',
      message: 'Se requiere iniciar sesión para reservar',
    })
    expect(reserveOutcome(401, null, true)).toEqual({
      kind: 'error',
      message: 'We could not complete the booking. Please try again.',
    })
  })

  it('409 timeUnavailable: the time was taken', () =>
    expect(reserveOutcome(409, { error: 'El horario…', timeUnavailable: true })).toEqual({ kind: 'slot-lost' }))

  it('409 when no therapist is free at that time any more (the booking route now flags it too): the time was taken', () =>
    expect(
      reserveOutcome(409, { error: 'Ese horario ya no está disponible. Por favor elige otro horario.', timeUnavailable: true }),
    ).toEqual({ kind: 'slot-lost' }))

  it('409 with a reason: must pay online, with the error line', () => {
    expect(reserveOutcome(409, { error: 'Esta cita debe pagarse en línea.', reason: 'peak' })).toEqual({
      kind: 'pay-online',
      reason: 'peak',
      message: 'Esta cita debe pagarse en línea.',
    })
    expect(reserveOutcome(409, { error: 'Esta cita debe pagarse en línea.', reason: 'spa_not_allowed' }, true)).toEqual({
      kind: 'pay-online',
      reason: 'spa_not_allowed',
      message: 'This appointment must be paid online.',
    })
  })

  it('400 promotion_invalid: the promotion line, never the raw code', () => {
    expect(reserveOutcome(400, { error: 'promotion_invalid' })).toEqual({
      kind: 'error',
      message: 'La promoción ya no está disponible.',
    })
    expect(reserveOutcome(400, { error: 'promotion_invalid' }, true)).toEqual({
      kind: 'error',
      message: 'This promotion is no longer available.',
    })
  })

  it("anything else: the route's error", () => {
    expect(reserveOutcome(400, { error: 'Solicitud inválida' })).toEqual({ kind: 'error', message: 'Solicitud inválida' })
    expect(reserveOutcome(409, { error: 'Tu cuenta está inactiva. Por favor contacta al spa para habilitarla.' })).toEqual({
      kind: 'error',
      message: 'Tu cuenta está inactiva. Por favor contacta al spa para habilitarla.',
    })
    expect(reserveOutcome(502, { error: 'No pudimos completar la reserva. Intenta de nuevo.' })).toEqual({
      kind: 'error',
      message: 'No pudimos completar la reserva. Intenta de nuevo.',
    })
  })

  it('or a generic line when there is none', () => {
    expect(reserveOutcome(500, null)).toEqual({ kind: 'error', message: 'No pudimos completar la reserva. Intenta de nuevo.' })
    expect(reserveOutcome(500, { error: '' }, true)).toEqual({
      kind: 'error',
      message: 'We could not complete the booking. Please try again.',
    })
    expect(reserveOutcome(409, {})).toEqual({ kind: 'error', message: 'No pudimos completar la reserva. Intenta de nuevo.' })
  })
})

const session: BagSession = {
  locationId: 2,
  locationName: 'San Francisco',
  services: [
    { sessionTypeId: 49, name: 'Masaje Relax 60', priceCents: 9000, durationMinutes: 60 },
    { sessionTypeId: 300, name: 'Extra Craneo 15', priceCents: 1500, durationMinutes: 15, isAddon: true },
  ],
  staffId: 100000064,
  staffRequested: false,
  startDateTime: '2026-12-10T17:00:00',
}

describe('reserveRequestBody', () => {
  it('sends the appointment as the reserve route reads it, minutes as duration', () =>
    expect(reserveRequestBody(session, null)).toEqual({
      locationId: 2,
      locationName: 'San Francisco',
      services: [
        { sessionTypeId: 49, name: 'Masaje Relax 60', duration: 60 },
        { sessionTypeId: 300, name: 'Extra Craneo 15', duration: 15 },
      ],
      staffId: 100000064,
      staffRequested: false,
      startDateTime: '2026-12-10T17:00:00',
    }))

  it('the promotion goes by id only (R6) and the gift code rides along', () =>
    expect(
      reserveRequestBody(
        { ...session, promotionId: 'promo-1', promotionName: 'Navidad', promoServiceIds: [49] },
        'MO000023',
      ),
    ).toMatchObject({ promotion: { id: 'promo-1' }, giftCode: 'MO000023' }))

  it('never sends a discount, a client, a name or a phone', () => {
    const body = reserveRequestBody({ ...session, promotionId: 'promo-1', promotionName: 'Navidad', promoServiceIds: [49] }, 'X1234')
    for (const key of ['globalDiscountPercent', 'clientId', 'clientName', 'clientPhone', 'promotionName', 'promoServiceIds']) {
      expect(body).not.toHaveProperty(key)
    }
  })

  it('a service without minutes is sent without duration (the booking route refuses it with its own line)', () =>
    expect(
      reserveRequestBody({ ...session, services: [{ sessionTypeId: 49, name: 'Masaje', priceCents: 9000 }] }, null).services,
    ).toEqual([{ sessionTypeId: 49, name: 'Masaje' }]))

  it('a staff member never recorded stays out', () => {
    const body = reserveRequestBody({ ...session, staffId: undefined, staffRequested: undefined }, null)
    expect(body).not.toHaveProperty('staffId')
    expect(body.staffRequested).toBe(false)
  })
})
