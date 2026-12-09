import { describe, it, expect, vi } from 'vitest'
import {
  addressAfterChange,
  appointmentCheck,
  checkAppointment,
  rescheduleChoice,
  rescheduleOutcome,
  rescheduleRequestBody,
  submitReschedule,
  type RescheduleBooking,
} from './reschedule'
import type { PanelChoice } from './types'

const booking: RescheduleBooking = {
  id: 'b-1',
  locationId: 1,
  locationName: 'Costa del Este',
  appointmentStart: '2026-12-12T15:00:00-05:00',
  services: [
    { sessionTypeId: 49, name: 'Mimosa Relax - 60 min', duration: 60 },
    { sessionTypeId: 80, name: 'Parafina', duration: 15 },
  ],
  staffId: 7,
  therapistName: 'Ana',
  staffRequested: true,
}

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const offline = () =>
  vi.fn(async () => {
    throw new TypeError('Failed to fetch')
  }) as unknown as typeof fetch

describe('appointmentCheck', () => {
  it('200 with the booking: open reschedule mode', () =>
    expect(appointmentCheck(200, { booking })).toEqual({ kind: 'open', booking }))

  it('200 without a usable booking: an error, never an empty panel', () => {
    expect(appointmentCheck(200, null)).toEqual({ kind: 'error' })
    expect(appointmentCheck(200, { booking: { ...booking, services: [] } })).toEqual({ kind: 'error' })
    expect(appointmentCheck(200, { booking: { ...booking, locationId: '1' } })).toEqual({ kind: 'error' })
  })

  it('401: sign in first', () => expect(appointmentCheck(401, { signIn: true })).toEqual({ kind: 'sign-in' }))

  it('403 paid: the paid line', () => expect(appointmentCheck(403, { reason: 'paid' })).toEqual({ kind: 'paid' }))

  it('409 multi_visit: the "varios servicios" line (a day of visits or a couples visit)', () =>
    expect(appointmentCheck(409, { reason: 'multi_visit' })).toEqual({ kind: 'multi-visit' }))

  it('multi_visit only counts with its own status', () => {
    expect(appointmentCheck(403, { reason: 'multi_visit' })).toEqual({ kind: 'refused' })
    expect(appointmentCheck(200, { reason: 'multi_visit' })).toEqual({ kind: 'error' })
  })

  it('other refusals: "can’t be changed here"', () => {
    expect(appointmentCheck(403, { reason: 'not_yours' })).toEqual({ kind: 'refused' })
    expect(appointmentCheck(404, { reason: 'not_found' })).toEqual({ kind: 'refused' })
    expect(appointmentCheck(409, { reason: 'started' })).toEqual({ kind: 'refused' })
    expect(appointmentCheck(400, { error: 'Cita no válida' })).toEqual({ kind: 'refused' })
  })

  it('a server failure: worth asking again', () => {
    expect(appointmentCheck(500, { error: 'No pudimos cargar la cita' })).toEqual({ kind: 'error' })
    expect(appointmentCheck(502, null)).toEqual({ kind: 'error' })
  })
})

describe('checkAppointment', () => {
  it('asks the appointment route by id', async () => {
    const f = answer(200, { booking })
    expect(await checkAppointment(123, f)).toEqual({ kind: 'open', booking })
    expect(f).toHaveBeenCalledWith('/api/booking/appointment/123')
  })
  it('a dropped connection is an error', async () => expect(await checkAppointment(123, offline())).toEqual({ kind: 'error' }))
  it('an unreadable body on a refusal still maps by status', async () => {
    const f = vi.fn(async () => new Response('<html>', { status: 401 })) as unknown as typeof fetch
    expect(await checkAppointment(123, f)).toEqual({ kind: 'sign-in' })
  })
})

const main = [{ id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false }]
const addons = [{ id: 80, name: 'Parafina', durationMinutes: 15, priceCents: 1500, isAddon: true }]

describe('rescheduleChoice', () => {
  it('spa, treatments and add-ons (told apart by the spa lists), the requested therapist', () =>
    expect(rescheduleChoice(booking, { main, addons })).toEqual({
      location: { id: 1, name: 'Costa del Este' },
      treatments: [{ id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 8000, isAddon: false }],
      addons: [{ id: 80, name: 'Parafina', durationMinutes: 15, priceCents: 1500, isAddon: true }],
      staff: { id: 7, name: 'Ana', imageUrl: null },
    }))

  it('no therapist when the client had not asked for one ("El mejor horario")', () =>
    expect(rescheduleChoice({ ...booking, staffRequested: false }, { main, addons }).staff).toBeNull())

  it('never carries a promotion', () => expect(rescheduleChoice(booking, { main, addons })).not.toHaveProperty('promotion'))

  it('keeps the booked length; a missing one comes from the list, else 0 (step 4 fills it)', () => {
    const b = { ...booking, services: [{ sessionTypeId: 49, name: 'Mimosa Relax - 60 min' }] }
    expect(rescheduleChoice(b, { main, addons }).treatments[0].durationMinutes).toBe(60)
    expect(rescheduleChoice(b, { main: null, addons: null }).treatments[0].durationMinutes).toBe(0)
    const longer = { ...booking, services: [{ sessionTypeId: 49, name: 'Mimosa Relax - 60 min', duration: 75 }] }
    expect(rescheduleChoice(longer, { main, addons }).treatments[0].durationMinutes).toBe(75)
  })

  it('lists that failed: everything a treatment, no prices (display only)', () => {
    const c = rescheduleChoice(booking, { main: null, addons: null })
    expect(c.treatments.map((t) => t.id)).toEqual([49, 80])
    expect(c.addons).toEqual([])
    expect(c.treatments.every((t) => t.priceCents === 0)).toBe(true)
  })

  it('a name the row lacks comes from the list', () => {
    const b = { ...booking, services: [{ sessionTypeId: 49, duration: 60 }] }
    expect(rescheduleChoice(b, { main, addons }).treatments[0].name).toBe('Mimosa Relax - 60 min')
  })

  it('the spa’s known name when the row has none', () => {
    expect(rescheduleChoice({ ...booking, locationName: null, locationId: 2 }, { main, addons }).location).toEqual({
      id: 2,
      name: 'San Francisco',
    })
  })

  it('a requested therapist without a saved name keeps the id', () =>
    expect(rescheduleChoice({ ...booking, therapistName: null }, { main, addons }).staff).toEqual({ id: 7, name: '', imageUrl: null }))

  it('a duplicated id is listed once', () => {
    const b = { ...booking, services: [booking.services[0], booking.services[0]] }
    expect(rescheduleChoice(b, { main, addons }).treatments).toHaveLength(1)
  })
})

const choice: PanelChoice = {
  location: { id: 1, name: 'Costa del Este' },
  treatments: main,
  addons,
  staff: { id: 7, name: 'Ana', imageUrl: null },
  date: '2026-12-15',
  time: '10:30',
}

describe('rescheduleRequestBody', () => {
  it('the new time, the old treatments and the appointment to replace', () =>
    expect(rescheduleRequestBody(choice, [3, 7], 555)).toEqual({
      locationId: 1,
      locationName: 'Costa del Este',
      services: [
        { sessionTypeId: 49, name: 'Mimosa Relax - 60 min', duration: 60 },
        { sessionTypeId: 80, name: 'Parafina', duration: 15 },
      ],
      staffId: 7,
      staffRequested: true,
      therapistName: 'Ana',
      startDateTime: '2026-12-15T10:30:00',
      totalDuration: 75,
      replaceAppointmentId: 555,
    }))

  it('"El mejor horario": the slot’s first free therapist, not requested, no name', () => {
    const b = rescheduleRequestBody({ ...choice, staff: null }, [3, 7], 555)
    expect(b.staffId).toBe(3)
    expect(b.staffRequested).toBe(false)
    expect(b).not.toHaveProperty('therapistName')
  })

  it('never a client, phone, discount, promotion or gift code', () => {
    const b = rescheduleRequestBody(
      { ...choice, promotion: { id: 'p-1', name: 'Promo', serviceIds: [49] } },
      [7],
      555,
    ) as unknown as Record<string, unknown>
    for (const k of ['clientId', 'clientName', 'clientPhone', 'globalDiscountPercent', 'promotion', 'promotionName', 'promoServiceIds', 'giftCode']) {
      expect(b).not.toHaveProperty(k)
    }
  })
})

describe('rescheduleOutcome', () => {
  it('200: changed, with the number', () =>
    expect(rescheduleOutcome(200, { success: true, confirmationNumber: 'MIM-1', replaced: true })).toEqual({
      kind: 'changed',
      confirmationNumber: 'MIM-1',
      oldCancelled: true,
    }))

  it('200 with replaced false: the old appointment is still there', () =>
    expect(rescheduleOutcome(200, { success: true, confirmationNumber: 'MIM-1', replaced: false })).toMatchObject({
      kind: 'changed',
      oldCancelled: false,
    }))

  it('200 without a readable body is still a booking (never sent again)', () =>
    expect(rescheduleOutcome(200, null)).toEqual({ kind: 'changed', confirmationNumber: '', oldCancelled: true }))

  it('401: sign in again', () =>
    expect(rescheduleOutcome(401, { error: 'Se requiere iniciar sesión para reservar' })).toEqual({ kind: 'sign-in' }))

  it('409 timeUnavailable: the time was just taken', () => {
    expect(rescheduleOutcome(409, { error: 'x', timeUnavailable: true })).toEqual({
      kind: 'slot-lost',
      message: 'Ese horario se acaba de ocupar. Elige otra hora.',
    })
    expect(rescheduleOutcome(409, { timeUnavailable: true }, true)).toEqual({
      kind: 'slot-lost',
      message: 'That time was just taken. Choose another time.',
    })
  })

  it('403 paid: the paid WhatsApp line, verbatim', () =>
    expect(rescheduleOutcome(403, { error: 'x', reason: 'paid' })).toEqual({
      kind: 'refused',
      paid: true,
      message: 'Para cambiar una cita pagada, escríbenos por WhatsApp',
    }))

  it('other refusals (403 not yours, 404 not found, 409 started): "Esta cita no se puede cambiar aquí"', () => {
    for (const [status, reason] of [
      [403, 'not_yours'],
      [404, 'not_found'],
      [409, 'started'],
    ] as const) {
      expect(rescheduleOutcome(status, { error: 'x', reason })).toEqual({
        kind: 'refused',
        paid: false,
        message: 'Esta cita no se puede cambiar aquí',
      })
    }
    expect(rescheduleOutcome(403, { reason: 'not_yours' }, true)).toMatchObject({ message: 'This appointment can’t be changed here' })
  })

  it('a 409 that is neither (inactive account) and other failures: the route’s line, else a generic one', () => {
    expect(rescheduleOutcome(409, { error: 'Tu cuenta está inactiva. Por favor contacta al spa para habilitarla.' })).toEqual({
      kind: 'error',
      message: 'Tu cuenta está inactiva. Por favor contacta al spa para habilitarla.',
    })
    expect(rescheduleOutcome(404, { error: 'Cliente no encontrado en Mindbody' })).toEqual({
      kind: 'error',
      message: 'Cliente no encontrado en Mindbody',
    })
    expect(rescheduleOutcome(500, null)).toEqual({ kind: 'error', message: 'No pudimos cambiar tu cita. Intenta de nuevo.' })
    expect(rescheduleOutcome(500, null, true)).toEqual({ kind: 'error', message: 'We couldn’t change your appointment. Please try again.' })
  })

  it('an unknown reason is not a refusal', () =>
    expect(rescheduleOutcome(403, { error: 'Prohibido', reason: 'other' })).toEqual({ kind: 'error', message: 'Prohibido' }))
})

describe('submitReschedule', () => {
  const body = rescheduleRequestBody(choice, [7], 555)

  it('posts the body to the booking route once', async () => {
    const f = answer(200, { success: true, confirmationNumber: 'MIM-1', replaced: true })
    expect(await submitReschedule(body, false, f)).toEqual({ kind: 'changed', confirmationNumber: 'MIM-1', oldCancelled: true })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(url).toBe('/api/mindbody/book')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual(body)
  })

  it('maps a refusal', async () =>
    expect(await submitReschedule(body, false, answer(403, { reason: 'paid' }))).toMatchObject({ kind: 'refused', paid: true }))

  it('a dropped connection is the generic error line', async () =>
    expect(await submitReschedule(body, false, offline())).toEqual({
      kind: 'error',
      message: 'No pudimos cambiar tu cita. Intenta de nuevo.',
    }))
})

describe('addressAfterChange', () => {
  it('drops ?replace= from the same locale\'s /reservar', () => {
    expect(addressAfterChange('/es/reservar', '?replace=9001')).toBe('/es/reservar')
    expect(addressAfterChange('/en/reservar/', '?promo=ABC&replace=9001')).toBe('/en/reservar')
  })

  it('stays where there is no ?replace= or the page is not /reservar', () => {
    expect(addressAfterChange('/es/reservar', '')).toBeNull()
    expect(addressAfterChange('/es/reservar', '?serviceId=12')).toBeNull()
    expect(addressAfterChange('/es/checkout', '?replace=9001')).toBeNull()
    expect(addressAfterChange('/es/menu', '?replace=9001')).toBeNull()
  })
})
