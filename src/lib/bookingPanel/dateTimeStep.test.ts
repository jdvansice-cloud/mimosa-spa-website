import { describe, it, expect } from 'vitest'
import { pickedTimeGone, qualifiedOnly, recapLine, timeStepView } from './dateTimeStep'
import { promotionForPanel } from './entryOptions'
import { toBagSession } from './toBagSession'
import type { AvailabilityDay, PanelChoice, PanelTreatment } from './types'

const dates = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16']

const days: AvailabilityDay[] = [
  {
    date: '2026-12-10',
    slots: [
      { time: '09:00', availableStaffIds: [3] },
      { time: '13:00', availableStaffIds: [3, 7] },
      { time: '15:00', availableStaffIds: [7] },
      { time: '18:00', availableStaffIds: [7] },
    ],
  },
  { date: '2026-12-11', slots: [{ time: '10:00', availableStaffIds: [3] }] },
  // A slot the route sent with nobody free: never offered (R8).
  { date: '2026-12-12', slots: [{ time: '11:00', availableStaffIds: [] }] },
  { date: '2026-12-14', slots: [{ time: '14:00', availableStaffIds: [7] }, { time: '16:00', availableStaffIds: [] }] },
]

const base = { dates, days, staffId: null, date: null, time: null, part: null }

describe('timeStepView', () => {
  it('marks the days with times for the best time, never counting a slot with nobody free', () => {
    const v = timeStepView(base)
    expect(v.open).toEqual({
      '2026-12-10': true,
      '2026-12-11': true,
      '2026-12-12': false,
      '2026-12-13': false,
      '2026-12-14': true,
      '2026-12-15': false,
      '2026-12-16': false,
    })
    expect(v.anyTimes).toBe(true)
  })

  it('never offers a slot whose availableStaffIds is empty (R8)', () => {
    const v = timeStepView({ ...base, date: '2026-12-14' })
    expect(v.shownDate).toBe('2026-12-14')
    expect(v.groups).toEqual({ manana: [], tarde: ['14:00'], noche: [] })
  })

  it('crosses out the days the chosen therapist has nothing', () => {
    const v = timeStepView({ ...base, staffId: 3 })
    expect(v.open['2026-12-10']).toBe(true)
    expect(v.open['2026-12-11']).toBe(true)
    expect(v.open['2026-12-14']).toBe(false)
  })

  it('shows the first day with times and its first part with times when nothing is picked', () => {
    const v = timeStepView({ ...base, staffId: 7 })
    expect(v.shownDate).toBe('2026-12-10')
    expect(v.groups).toEqual({ manana: [], tarde: ['13:00', '15:00'], noche: ['18:00'] })
    expect(v.part).toBe('tarde')
    expect(v.shownTime).toBeNull()
    expect(v.slot).toBeNull()
  })

  it('keeps the picked day, part and time, and gives the slot', () => {
    const v = timeStepView({ ...base, date: '2026-12-10', time: '18:00', part: null })
    expect(v.shownDate).toBe('2026-12-10')
    expect(v.part).toBe('noche')
    expect(v.shownTime).toBe('18:00')
    expect(v.slot).toEqual({ time: '18:00', availableStaffIds: [7] })
    expect(timeStepView({ ...base, date: '2026-12-10', time: '18:00', part: 'manana' }).part).toBe('manana')
  })

  it('drops a picked day or time that is not offered (other week, crossed out, taken)', () => {
    expect(timeStepView({ ...base, date: '2026-12-20', time: '09:00' }).shownDate).toBe('2026-12-10')
    expect(timeStepView({ ...base, date: '2026-12-20', time: '09:00' }).shownTime).toBeNull()
    expect(timeStepView({ ...base, staffId: 3, date: '2026-12-14' }).shownDate).toBe('2026-12-10')
    expect(timeStepView({ ...base, date: '2026-12-10', time: '10:30' }).shownTime).toBeNull()
    expect(timeStepView({ ...base, staffId: 3, date: '2026-12-10', time: '15:00' }).shownTime).toBeNull()
  })

  it('falls back to the first part with times when the picked part is empty', () => {
    expect(timeStepView({ ...base, date: '2026-12-11', part: 'noche' }).part).toBe('manana')
  })

  it('says when the chosen therapist has nothing in the week', () => {
    const v = timeStepView({ ...base, staffId: 99 })
    expect(v.anyTimes).toBe(false)
    expect(v.shownDate).toBeNull()
    expect(v.part).toBeNull()
  })
})

// A promotion offered on some days only (a link-only offer, Monday to Thursday).
describe('timeStepView with the promotion\'s days', () => {
  // Friday 11 to Thursday 17: times on Friday 11 and Monday 14.
  const fromFriday = ['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']
  const onFriday = { ...base, dates: fromFriday }
  const monThu = [1, 2, 3, 4]

  it('a day outside them is not open, even with times', () => {
    const v = timeStepView({ ...onFriday, weekdays: monThu })
    expect(v.open['2026-12-11']).toBe(false)
    expect(v.open['2026-12-14']).toBe(true)
  })

  it('the first day shown skips it: the first allowed day with times', () => {
    expect(timeStepView(onFriday).shownDate).toBe('2026-12-11')
    expect(timeStepView({ ...onFriday, weekdays: monThu }).shownDate).toBe('2026-12-14')
  })

  it('a picked day outside them is dropped, with its time', () => {
    const v = timeStepView({ ...onFriday, weekdays: monThu, date: '2026-12-11', time: '10:00' })
    expect(v.shownDate).toBe('2026-12-14')
    expect(v.shownTime).toBeNull()
    expect(v.slot).toBeNull()
  })

  it('no days (null) is any day, as before', () => {
    expect(timeStepView({ ...onFriday, weekdays: null }).open).toEqual(timeStepView(onFriday).open)
  })

  it('a linked promotion with weekdays [1,2,3,4] yields Friday disabled', () => {
    const linked = promotionForPanel(
      {
        id: 'p-oferta',
        title_es: 'Oferta primera visita',
        price: 59,
        mindbody_service_ids: [49],
        services: [{ Id: 49, Name: 'Mimosa Relax - 60 min', Duration: 60, Price: 80 }],
        weekdays: [1, 2, 3, 4],
      },
      'es',
    )
    expect(linked).not.toBeNull()
    const v = timeStepView({ ...onFriday, weekdays: linked!.weekdays })
    expect(v.open['2026-12-11']).toBe(false)
    expect(v.shownDate).toBe('2026-12-14')
  })
})

describe('qualifiedOnly (fix round 1)', () => {
  it('keeps the days as they are without a qualified list', () => {
    expect(qualifiedOnly(days, null)).toBe(days)
  })

  it('keeps only qualified therapists in each slot and drops slots and days left empty', () => {
    expect(qualifiedOnly(days, [7])).toEqual([
      {
        date: '2026-12-10',
        slots: [
          { time: '13:00', availableStaffIds: [7] },
          { time: '15:00', availableStaffIds: [7] },
          { time: '18:00', availableStaffIds: [7] },
        ],
      },
      { date: '2026-12-14', slots: [{ time: '14:00', availableStaffIds: [7] }] },
    ])
  })

  it('"El mejor horario" never offers a time only an unqualified therapist has, and the bag gets a qualified one', () => {
    // 09:00 and 11-Dec 10:00 have only therapist 3, who can't do the treatment.
    const v = timeStepView({ ...base, days: qualifiedOnly(days, [7, 12]), date: '2026-12-10', time: '13:00' })
    expect(v.open['2026-12-11']).toBe(false)
    expect(v.groups.manana).toEqual([])
    expect(v.slot).toEqual({ time: '13:00', availableStaffIds: [7] })
    const choice: PanelChoice = {
      location: { id: 1, name: 'Costa del Este' },
      treatments: [{ id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 7900, isAddon: false }],
      addons: [],
      staff: null,
      date: '2026-12-10',
      time: '13:00',
    }
    expect(toBagSession(choice, v.slot!.availableStaffIds).staffId).toBe(7)
  })

  it('a chosen therapist who isn’t qualified has no times (so "Ver con cualquier terapeuta" shows)', () => {
    const v = timeStepView({ ...base, days: qualifiedOnly(days, [7]), staffId: 3 })
    expect(v.anyTimes).toBe(false)
    expect(Object.values(v.open).every((open) => !open)).toBe(true)
  })
})

describe('recapLine', () => {
  const relax: PanelTreatment = { id: 49, name: 'Mimosa Relax - 60 min', durationMinutes: 60, priceCents: 7900, isAddon: false }
  const exfo: PanelTreatment = { id: 81, name: 'Exfoliación', durationMinutes: 20, priceCents: 2900, isAddon: true }
  it('recalls treatments, minutes, therapist and spa as in the mockup', () => {
    expect(recapLine({ treatments: [relax], addons: [exfo], staffName: 'Ana', locationName: 'Costa del Este' }, 'es')).toBe(
      'Mimosa Relax 60 + Exfoliación · 80 min · con Ana · Costa del Este',
    )
  })
  it('names a promotion, then any extra treatment or add-on', () => {
    const facial: PanelTreatment = { id: 61, name: 'Facial Express', durationMinutes: 30, priceCents: 4000, isAddon: false }
    const promotion = { id: 'p', name: 'Relax + Facial', serviceIds: [49, 61] }
    expect(recapLine({ treatments: [relax, facial], addons: [exfo], staffName: null, locationName: 'Costa del Este', promotion }, 'es')).toBe(
      'Relax + Facial + Exfoliación · 110 min · cualquier terapeuta · Costa del Este',
    )
    expect(recapLine({ treatments: [relax, facial], addons: [], staffName: 'Ana', locationName: 'Costa del Este', promotion }, 'es')).toBe(
      'Relax + Facial · 90 min · con Ana · Costa del Este',
    )
  })
  it('says any therapist for the best time, in English too', () => {
    expect(recapLine({ treatments: [relax], addons: [], staffName: null, locationName: 'San Francisco' }, 'en')).toBe(
      'Mimosa Relax 60 · 60 min · any therapist · San Francisco',
    )
    expect(recapLine({ treatments: [relax], addons: [], staffName: null, locationName: 'San Francisco' }, 'es')).toBe(
      'Mimosa Relax 60 · 60 min · cualquier terapeuta · San Francisco',
    )
  })
  it('for two: both treatments, the length once, two therapists from the team', () => {
    const stones: PanelTreatment = { id: 52, name: 'Piedras Calientes - 60 min', durationMinutes: 60, priceCents: 8500, isAddon: false }
    const c = { treatments: [relax], addons: [], staffName: null, locationName: 'Costa del Este', couples: { companion: stones } }
    expect(recapLine(c, 'es')).toBe('Mimosa Relax 60 + Piedras Calientes 60 · 60 min · para dos · Dos terapeutas del equipo · Costa del Este')
    expect(recapLine(c, 'en')).toBe(
      'Mimosa Relax 60 + Piedras Calientes 60 · 60 min · for two · Two therapists from our team · Costa del Este',
    )
  })
  it('for two with add-ons: each person\'s treatment and add-on, the length once', () => {
    const stones: PanelTreatment = { id: 52, name: 'Piedras Calientes - 60 min', durationMinutes: 60, priceCents: 8500, isAddon: false }
    const a: PanelTreatment = { id: 80, name: 'Extra Piedras Calientes (15 min)', durationMinutes: 15, priceCents: 1500, isAddon: true }
    const b: PanelTreatment = { id: 81, name: 'Extra Craneo Facial (15 min)', durationMinutes: 15, priceCents: 1500, isAddon: true }
    const c = { treatments: [relax], addons: [a], staffName: null, locationName: 'Costa del Este', couples: { companion: stones, companionAddon: b } }
    expect(recapLine(c, 'es')).toBe(
      'Mimosa Relax 60 + Extra Piedras Calientes · Piedras Calientes 60 + Extra Craneo Facial · 75 min · para dos · Dos terapeutas del equipo · Costa del Este',
    )
  })
  it('for two with the same treatment: named for each, nothing deduplicated away', () => {
    const c = { treatments: [relax], addons: [], staffName: null, locationName: 'San Francisco', couples: { companion: relax } }
    expect(recapLine(c, 'es')).toBe('Mimosa Relax 60 + Mimosa Relax 60 · 60 min · para dos · Dos terapeutas del equipo · San Francisco')
  })
})

describe('pickedTimeGone', () => {
  const view = (date: string | null) => timeStepView({ dates, days, staffId: null, date, time: null, part: null })

  it('is true when the asked time is not offered on the shown day', () => {
    expect(pickedTimeGone(view('2026-12-10'), { date: '2026-12-10', time: '10:00' }, false)).toBe(true)
  })
  it('is false when it is still offered', () => {
    expect(pickedTimeGone(view('2026-12-10'), { date: '2026-12-10', time: '13:00' }, false)).toBe(false)
  })
  it('is true when the asked day is no longer open', () => {
    expect(pickedTimeGone(view('2026-12-12'), { date: '2026-12-12', time: '11:00' }, false)).toBe(true)
  })
  it('is false while loading or without an asked time', () => {
    expect(pickedTimeGone(view('2026-12-10'), { date: '2026-12-10', time: '10:00' }, true)).toBe(false)
    expect(pickedTimeGone(view('2026-12-10'), null, false)).toBe(false)
  })
  it('is false when the times failed to load (no day looks open, but nothing is known)', () => {
    // A failed read leaves no days: the asked day looks closed. Step 4 passes `loading || failed`.
    const failedView = timeStepView({ dates, days: [], staffId: null, date: '2026-12-11', time: null, part: null })
    expect(failedView.open['2026-12-11']).toBe(false)
    expect(pickedTimeGone(failedView, { date: '2026-12-11', time: '10:00' }, true)).toBe(false)
  })
  it('is false when the asked day is in another week than the one shown', () => {
    const nextWeek = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']
    const v = timeStepView({ dates: nextWeek, days: [], staffId: null, date: '2026-12-11', time: null, part: null })
    expect(pickedTimeGone(v, { date: '2026-12-11', time: '10:00' }, false)).toBe(false)
  })
})
