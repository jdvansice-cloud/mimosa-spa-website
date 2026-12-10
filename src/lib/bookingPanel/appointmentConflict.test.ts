import { describe, it, expect } from 'vitest'
import { addToBagAction, canAddToAppointment, conflictMessage, mergeIntoAppointment, offeredAtSpa } from './appointmentConflict'
import { fromBagSession } from './toBagSession'
import type { BagSession } from '@/lib/bag/store'
import type { PanelChoice, PanelTreatment } from './types'

const relax: PanelTreatment = { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 7900, isAddon: false }
const facial: PanelTreatment = { id: 60, name: 'Facial Hidratante - 50 min', durationMinutes: 50, priceCents: 6500, isAddon: false }
const parafina: PanelTreatment = { id: 80, name: 'Parafina', durationMinutes: 20, priceCents: 1500, isAddon: true }
const exfo: PanelTreatment = { id: 81, name: 'Exfoliación', durationMinutes: 20, priceCents: 2900, isAddon: true }

const bagSession: BagSession = {
  locationId: 2,
  locationName: 'San Francisco',
  services: [
    { sessionTypeId: 49, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60, isAddon: false },
    { sessionTypeId: 80, name: 'Parafina', priceCents: 1500, durationMinutes: 20, isAddon: true },
  ],
  staffId: 7,
  staffRequested: true,
  staffName: 'Ana',
  startDateTime: '2026-12-10T15:00:00',
}

describe('mergeIntoAppointment', () => {
  it('adds the new treatments and add-ons to the bag appointment, keeping its spa and therapist', () => {
    const existing = fromBagSession(bagSession).choice
    const merged = mergeIntoAppointment(existing, { treatments: [facial, relax], addons: [parafina, exfo], promotion: null })
    expect(merged.location).toEqual({ id: 2, name: 'San Francisco' })
    expect(merged.staff).toEqual({ id: 7, name: 'Ana', imageUrl: null })
    expect(merged.treatments.map((t) => t.id)).toEqual([49, 60])
    expect(merged.addons.map((a) => a.id)).toEqual([80, 81])
    expect(merged.promotion).toBeUndefined()
  })

  it('keeps the bag appointment’s best time (no therapist) as it is', () => {
    const existing = fromBagSession({ ...bagSession, staffRequested: false, staffName: undefined }).choice
    expect(mergeIntoAppointment(existing, { treatments: [facial], addons: [] }).staff).toBeNull()
  })

  it('keeps the bag appointment’s promotion, else carries the new one', () => {
    const promo = { id: 'p1', name: 'Dúo', serviceIds: [49] }
    const other = { id: 'p2', name: 'Otra', serviceIds: [60] }
    const existing: Omit<PanelChoice, 'date' | 'time'> = { ...fromBagSession(bagSession).choice, promotion: promo }
    expect(mergeIntoAppointment(existing, { treatments: [facial], addons: [], promotion: other }).promotion).toEqual(promo)
    const plain = fromBagSession(bagSession).choice
    expect(mergeIntoAppointment(plain, { treatments: [facial], addons: [], promotion: other }).promotion).toEqual(other)
  })

  it('"Añadir a esa cita" keeps the promotion price, from the bag appointment or the new choice', () => {
    const promo = { id: 'p1', name: 'Dúo', serviceIds: [49], priceCents: 6900 }
    const bagWithPromo = fromBagSession({ ...bagSession, promotionId: 'p1', promotionName: 'Dúo', promoServiceIds: [49], promotionPriceCents: 6900 }).choice
    expect(mergeIntoAppointment(bagWithPromo, { treatments: [facial], addons: [] }).promotion).toEqual(promo)
    const plain = fromBagSession(bagSession).choice
    expect(mergeIntoAppointment(plain, { treatments: [facial], addons: [], promotion: promo }).promotion).toEqual(promo)
  })

  it('never lists an add-on that is already a treatment', () => {
    const existing = fromBagSession(bagSession).choice
    const merged = mergeIntoAppointment(existing, { treatments: [], addons: [{ ...relax, isAddon: true }] })
    expect(merged.addons.map((a) => a.id)).toEqual([80])
  })
})

describe('offeredAtSpa (fix round 1: new items from another spa)', () => {
  it('keeps only what the bag’s spa offers and says something was dropped', () => {
    const r = offeredAtSpa({ treatments: [relax, facial], addons: [parafina, exfo] }, { main: [49, 60], addons: [81] })
    expect(r.treatments.map((t) => t.id)).toEqual([49, 60])
    expect(r.addons.map((a) => a.id)).toEqual([81])
    expect(r.dropped).toBe(true)
  })
  it('drops nothing when everything is offered', () => {
    const r = offeredAtSpa({ treatments: [relax], addons: [parafina] }, { main: [49], addons: [80] })
    expect(r).toEqual({ treatments: [relax], addons: [parafina], promotion: null, dropped: false })
  })
  it('drops nothing of a kind whose list couldn’t be read', () => {
    const r = offeredAtSpa({ treatments: [relax], addons: [parafina] }, { main: null, addons: null })
    expect(r.dropped).toBe(false)
    expect(r.treatments).toEqual([relax])
    expect(r.addons).toEqual([parafina])
  })
  it('lets a promotion go when one of its treatments is dropped, else keeps it', () => {
    const promo = { id: 'p1', name: 'Dúo', serviceIds: [49, 60] }
    expect(offeredAtSpa({ treatments: [relax, facial], addons: [], promotion: promo }, { main: [49], addons: [] }).promotion).toBeNull()
    expect(offeredAtSpa({ treatments: [relax, facial], addons: [exfo], promotion: promo }, { main: [49, 60], addons: [] }).promotion).toEqual(promo)
  })
  it('a kept promotion keeps its price', () => {
    const promo = { id: 'p1', name: 'Dúo', serviceIds: [49, 60], priceCents: 11900 }
    expect(offeredAtSpa({ treatments: [relax, facial], addons: [], promotion: promo }, { main: [49, 60], addons: [] }).promotion).toEqual(promo)
  })
  it('feeds the merge so the bag appointment only gains what its spa offers', () => {
    const existing = fromBagSession(bagSession).choice
    const offered = offeredAtSpa({ treatments: [facial], addons: [exfo] }, { main: [49, 60], addons: [80] })
    const merged = mergeIntoAppointment(existing, offered)
    expect(merged.treatments.map((t) => t.id)).toEqual([49, 60])
    expect(merged.addons.map((a) => a.id)).toEqual([80])
    expect(merged.location.id).toBe(2)
  })
})

describe('addToBagAction', () => {
  const now = new Date('2026-12-09T15:00:00-05:00')
  it('puts the appointment in an empty bag', () => {
    expect(addToBagAction(null, 'menu', now)).toBe('set')
  })
  it('asks when the bag already holds an appointment', () => {
    expect(addToBagAction(bagSession, 'menu', now)).toBe('ask')
  })
  it('replaces without asking when the panel was opened on the bag’s own appointment', () => {
    expect(addToBagAction(bagSession, 'bag', now)).toBe('set')
  })
  it('replaces without asking an appointment whose time has passed', () => {
    expect(addToBagAction({ ...bagSession, startDateTime: '2026-12-09T14:00:00' }, 'menu', now)).toBe('set')
  })
})

describe('conflictMessage', () => {
  it('names the bag appointment’s treatments, day and time', () => {
    expect(conflictMessage(bagSession, 'es')).toBe(
      'Tu bolsa ya tiene una cita (Mimosa Relax, jue 10 dic 3:00 pm). ¿Añadir este tratamiento a esa cita o reemplazarla?',
    )
    expect(conflictMessage(bagSession, 'en')).toBe(
      'Your bag already has an appointment (Mimosa Relax, Thu, Dec 10 3:00 PM). Add this treatment to that appointment, or replace it?',
    )
  })
})

describe('couples appointments and the conflict question', () => {
  const svc = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  const other = { sessionTypeId: 102, name: 'Piedras Calientes - 60 min', priceCents: 8900, durationMinutes: 60 }
  const couples = { companionService: other }
  it('"Añadir a esa cita" only between two single appointments', () => {
    expect(canAddToAppointment({}, {})).toBe(true)
    expect(canAddToAppointment({ couples }, {})).toBe(false)
    expect(canAddToAppointment({}, { couples })).toBe(false)
  })
  it('the message names both treatments', () => {
    const s: BagSession = { locationId: 1, locationName: 'CDE', services: [svc], couples, startDateTime: '2030-01-10T10:00:00' }
    const m = conflictMessage(s, 'es')
    expect(m).toContain('Mimosa Relax')
    expect(m).toContain('Piedras Calientes')
  })
})

describe('conflictMessage when adding is not offered', () => {
  const svc = { sessionTypeId: 101, name: 'Mimosa Relax - 60 min', priceCents: 7900, durationMinutes: 60 }
  const s: BagSession = { locationId: 1, locationName: 'CDE', services: [svc], startDateTime: '2030-01-10T10:00:00' }
  it('ends in the replace question only (ES)', () => {
    const m = conflictMessage(s, 'es', false)
    expect(m).toContain('Mimosa Relax')
    expect(m.endsWith('¿Quieres reemplazarla?')).toBe(true)
    expect(m).not.toContain('Añadir')
  })
  it('ends in the replace question only (EN)', () => {
    const m = conflictMessage(s, 'en', false)
    expect(m.endsWith('Do you want to replace it?')).toBe(true)
    expect(m).not.toContain('Add this treatment')
  })
  it('the add form is unchanged', () => {
    expect(conflictMessage(s, 'es')).toBe(conflictMessage(s, 'es', true))
    expect(conflictMessage(s, 'es')).toContain('¿Añadir este tratamiento a esa cita o reemplazarla?')
    expect(conflictMessage(s, 'en')).toContain('Add this treatment to that appointment, or replace it?')
  })
})
