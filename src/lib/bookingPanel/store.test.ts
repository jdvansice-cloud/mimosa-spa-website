import { beforeEach, describe, expect, it } from 'vitest'
import { useBookingPanel } from './store'
import type { PanelStaff, PanelTreatment } from './types'

const t = (id: number, name: string, min = 60, isAddon = false): PanelTreatment => ({
  id,
  name,
  durationMinutes: min,
  priceCents: 5000,
  isAddon,
})
const relax60 = t(1, 'Mimosa Relax - 60 min', 60)
const relax90 = t(2, 'Mimosa Relax - 90 min', 90)
const facial = t(3, 'Facial - 60 min', 60)
const addonA = t(10, 'Exfoliación', 15, true)
const addonB = t(11, 'Masaje de pies', 15, true)
const cde = { id: 1, name: 'Costa del Este' }
const sfc = { id: 2, name: 'San Francisco' }
const ana: PanelStaff = { id: 7, name: 'Ana', imageUrl: null }

const s = () => useBookingPanel.getState()

beforeEach(() => {
  useBookingPanel.getState().close()
  useBookingPanel.getState().open({})
})

describe('open', () => {
  it('book mode starts at step 1 with the treatment and catalog', () => {
    s().open({ treatment: relax60, allTreatments: [relax60, relax90], entry: 'reservar' })
    expect(s()).toMatchObject({ isOpen: true, mode: 'book', step: 1, entry: 'reservar' })
    expect(s().treatments).toEqual([relax60])
    expect(s().catalog).toEqual([relax60, relax90])
  })

  it('defaults entry to menu and resets everything each time', () => {
    s().open({ treatment: relax60 })
    s().setLocation(cde, [])
    s().open({})
    expect(s()).toMatchObject({
      entry: 'menu',
      location: null,
      treatments: [],
      catalog: [],
      notice: null,
      promotion: null,
      replaceAppointmentId: null,
    })
  })

  it('promotion mode keeps the promotion and its fixed treatments', () => {
    s().open({
      promotion: { id: 'p1', name: 'Promo', serviceIds: [1, 3], treatments: [relax60, facial] },
    })
    expect(s().mode).toBe('promotion')
    expect(s().step).toBe(1)
    expect(s().treatments).toEqual([relax60, facial])
    expect(s().promotion).toEqual({ id: 'p1', name: 'Promo', serviceIds: [1, 3] })
  })

  it('reschedule opens at step 3 and back never goes below 3', () => {
    s().open({
      reschedule: {
        appointmentId: 99,
        choice: { location: cde, treatments: [relax60], addons: [], staff: ana },
      },
    })
    expect(s()).toMatchObject({ mode: 'reschedule', step: 3, replaceAppointmentId: 99, staffMode: 'mine' })
    expect(s().staff).toEqual(ana)
    s().back()
    expect(s().step).toBe(3)
  })

  it('resume opens at step 4 with the choice, date and time', () => {
    s().open({
      entry: 'bag',
      resume: {
        choice: { location: cde, treatments: [relax60], addons: [addonA], staff: ana },
        date: '2026-12-20',
        time: '10:00',
      },
    })
    expect(s()).toMatchObject({
      step: 4,
      mode: 'book',
      entry: 'bag',
      staffMode: 'mine',
      date: '2026-12-20',
      time: '10:00',
    })
    expect(s().choice()).toMatchObject({ location: cde, staff: ana, addons: [addonA] })
  })

  it('resume with no staff is best time and with a promotion is promotion mode', () => {
    s().open({
      resume: {
        choice: {
          location: sfc,
          treatments: [relax60],
          addons: [],
          staff: null,
          promotion: { id: 'p', name: 'P', serviceIds: [1] },
        },
      },
    })
    expect(s()).toMatchObject({ mode: 'promotion', staffMode: 'best', step: 4, date: null, time: null })
    expect(s().promotion).toEqual({ id: 'p', name: 'P', serviceIds: [1] })
  })

  it('close only closes', () => {
    s().open({ treatment: relax60 })
    s().close()
    expect(s().isOpen).toBe(false)
    expect(s().treatments).toEqual([relax60])
  })
})

describe('steps', () => {
  it('next stops at 4 and back stops at 1', () => {
    for (let i = 0; i < 6; i++) s().next()
    expect(s().step).toBe(4)
    for (let i = 0; i < 6; i++) s().back()
    expect(s().step).toBe(1)
    s().goTo(3)
    expect(s().step).toBe(3)
  })
})

describe('treatments', () => {
  it('setLength swaps within the length group', () => {
    s().open({ treatment: relax60, allTreatments: [relax60, relax90, facial] })
    s().addTreatment(facial)
    s().setLength(relax90)
    expect(s().treatments).toEqual([relax90, facial])
  })

  it('addTreatment appends once', () => {
    s().open({ treatment: relax60 })
    s().addTreatment(facial)
    s().addTreatment(facial)
    expect(s().treatments).toEqual([relax60, facial])
  })

  it('both are no-ops in promotion mode', () => {
    s().open({
      allTreatments: [relax60, relax90],
      promotion: { id: 'p1', name: 'Promo', serviceIds: [1], treatments: [relax60] },
    })
    s().setLength(relax90)
    s().addTreatment(facial)
    expect(s().treatments).toEqual([relax60])
  })

  it('removeTreatment removes one, never the last, and not in promotion mode', () => {
    s().open({ treatment: relax60 })
    s().addTreatment(facial)
    s().removeTreatment(relax60.id)
    expect(s().treatments).toEqual([facial])
    s().removeTreatment(facial.id)
    expect(s().treatments).toEqual([facial])
    s().open({
      promotion: { id: 'p1', name: 'Promo', serviceIds: [1, 3], treatments: [relax60, facial] },
    })
    s().removeTreatment(facial.id)
    expect(s().treatments).toEqual([relax60, facial])
  })

  it('toggleAddon adds and removes', () => {
    s().toggleAddon(addonA)
    expect(s().addons).toEqual([addonA])
    s().toggleAddon(addonA)
    expect(s().addons).toEqual([])
  })
})

describe('setLocation', () => {
  it('first choice clears nothing and sets no notice', () => {
    s().open({ treatment: relax60 })
    s().toggleAddon(addonA)
    s().setLocation(cde, [])
    expect(s().location).toEqual(cde)
    expect(s().addons).toEqual([addonA])
    expect(s().notice).toBeNull()
  })

  it('the same location changes nothing', () => {
    s().setLocation(cde, [10])
    s().toggleAddon(addonA)
    s().setStaffMode('mine')
    s().setStaff(ana)
    s().setDate('2026-12-20')
    s().setTime('10:00')
    s().setLocation({ ...cde }, [])
    expect(s()).toMatchObject({ staff: ana, staffMode: 'mine', date: '2026-12-20', time: '10:00' })
    expect(s().addons).toEqual([addonA])
    expect(s().notice).toBeNull()
  })

  it('a different location drops unoffered add-ons and clears therapist, date, time', () => {
    s().open({ treatment: relax60 })
    s().setLocation(cde, [])
    s().toggleAddon(addonA)
    s().toggleAddon(addonB)
    s().setStaffMode('mine')
    s().setStaff(ana)
    s().setDate('2026-12-20')
    s().setTime('10:00')
    s().setLocation(sfc, [11])
    expect(s().addons).toEqual([addonB])
    expect(s()).toMatchObject({ staff: null, staffMode: null, date: null, time: null })
    expect(s().notice).toBe('Quitamos lo que no se ofrece en este spa.')
    expect(s().treatments).toEqual([relax60])
  })

  it('a different location with every add-on offered sets no notice', () => {
    s().setLocation(cde, [])
    s().toggleAddon(addonA)
    s().setStaffMode('best')
    s().setLocation(sfc, [10])
    expect(s().notice).toBeNull()
    expect(s().staffMode).toBeNull()
  })
})

describe('staff, date, time', () => {
  it("setStaffMode('best') clears staff", () => {
    s().setStaffMode('mine')
    s().setStaff(ana)
    s().setStaffMode('best')
    expect(s().staff).toBeNull()
    expect(s().staffMode).toBe('best')
  })

  it('setDate clears time', () => {
    s().setDate('2026-12-20')
    s().setTime('10:00')
    s().setDate('2026-12-21')
    expect(s().time).toBeNull()
    expect(s().date).toBe('2026-12-21')
  })
})

describe('choice()', () => {
  it('is null until location, date, time and a treatment are set, then equals the state', () => {
    expect(s().choice()).toBeNull()
    s().open({ treatment: relax60 })
    s().setLocation(cde, [])
    s().setDate('2026-12-20')
    expect(s().choice()).toBeNull()
    s().setTime('10:00')
    expect(s().choice()).toEqual({
      location: cde,
      treatments: [relax60],
      addons: [],
      staff: null,
      date: '2026-12-20',
      time: '10:00',
    })
    s().setStaffMode('mine')
    s().setStaff(ana)
    expect(s().choice()?.staff).toEqual(ana)
  })

  it('is null without a treatment and carries the promotion', () => {
    s().setLocation(cde, [])
    s().setDate('2026-12-20')
    s().setTime('10:00')
    expect(s().choice()).toBeNull()
    s().open({ promotion: { id: 'p', name: 'P', serviceIds: [1], treatments: [relax60] } })
    s().setLocation(cde, [])
    s().setDate('2026-12-20')
    s().setTime('10:00')
    expect(s().choice()?.promotion).toEqual({ id: 'p', name: 'P', serviceIds: [1] })
  })
})
