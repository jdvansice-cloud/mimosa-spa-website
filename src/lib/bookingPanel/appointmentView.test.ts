import { describe, it, expect } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { appointmentView } from './appointmentView'

const session: BagSession = {
  locationId: 1,
  locationName: 'Costa del Este',
  services: [
    { sessionTypeId: 49, name: 'Masaje Relax 60', priceCents: 9000, durationMinutes: 60 },
    { sessionTypeId: 300, name: 'Extra Craneo 15', priceCents: 1500, durationMinutes: 15, isAddon: true },
  ],
  staffId: 100000064,
  staffRequested: true,
  staffName: 'Yessenia',
  startDateTime: '2026-12-10T17:00:00',
}

describe('appointmentView', () => {
  it('treatments, day and time, spa and the therapist asked for', () =>
    expect(appointmentView(session, 'es')).toEqual({
      treatments: ['Masaje Relax 60', '+ Extra Craneo 15'],
      when: 'Jueves 10 de diciembre · 5:00 pm',
      spa: 'Costa del Este',
      therapist: 'Yessenia',
      couples: false,
    }))

  it('in English', () => expect(appointmentView(session, 'en').when).toBe('Thursday, December 10 · 5:00 PM'))

  it('no therapist when none was asked for, even if one was recorded', () =>
    expect(appointmentView({ ...session, staffRequested: false, staffName: undefined }, 'es').therapist).toBeNull())
})

describe('a couples appointment', () => {
  const relax = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  it('lists the booker and the companion treatment, even when the same', () => {
    const same: BagSession = { ...session, services: [relax], couples: { companionService: relax } }
    const v = appointmentView(same, 'es')
    expect(v.couples).toBe(true)
    expect(v.treatments).toEqual(['Mimosa Relax - 60 min', 'Mimosa Relax - 60 min'])
  })
})
