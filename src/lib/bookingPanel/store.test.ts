import { beforeEach, describe, expect, it } from 'vitest'
import { FEATURES } from '../nav'
import { LOCATION_NOTICE, selectBackLocked, useBookingPanel } from './store'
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
  // A send in flight outlives open(): clear the one a test left.
  useBookingPanel.setState({ rescheduleSending: null })
  useBookingPanel.getState().open({})
})

describe('open from the homepage', () => {
  const choice = { location: cde, treatments: [relax60], addons: [], staff: null }

  it('a card opens the treatment step with entry home', () => {
    s().open({ treatment: relax60, entry: 'home' })
    expect(s()).toMatchObject({ step: 'treatment', entry: 'home', askedTime: null })
  })

  it('a time chip opens the time step and remembers the asked time', () => {
    s().open({ resume: { choice, date: '2026-12-11', time: '10:00' }, entry: 'home' })
    expect(s()).toMatchObject({ step: 'time', entry: 'home', date: '2026-12-11', time: '10:00' })
    expect(s().askedTime).toEqual({ date: '2026-12-11', time: '10:00' })
  })

  it('does not remember it from any other entry', () => {
    s().open({ resume: { choice, date: '2026-12-11', time: '10:00' }, entry: 'bag' })
    expect(s().askedTime).toBeNull()
  })

  it('needs both date and time', () => {
    s().open({ resume: { choice, date: '2026-12-11' }, entry: 'home' })
    expect(s().askedTime).toBeNull()
  })

  it('setTime, setDate and close clear it; a later open does not carry it', () => {
    const ask = () => s().open({ resume: { choice, date: '2026-12-11', time: '10:00' }, entry: 'home' })
    ask()
    s().setTime('11:00')
    expect(s().askedTime).toBeNull()
    ask()
    s().setDate('2026-12-12')
    expect(s().askedTime).toBeNull()
    ask()
    s().close()
    expect(s().askedTime).toBeNull()
    ask()
    s().open({ treatment: relax60, entry: 'menu' })
    expect(s().askedTime).toBeNull()
  })
})

describe('open', () => {
  it('book mode starts at step 1 with the treatment and catalog', () => {
    s().open({ treatment: relax60, allTreatments: [relax60, relax90], entry: 'reservar' })
    expect(s()).toMatchObject({ isOpen: true, mode: 'book', step: 'treatment', entry: 'reservar' })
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
    expect(s().step).toBe('treatment')
    expect(s().treatments).toEqual([relax60, facial])
    expect(s().promotion).toEqual({ id: 'p1', name: 'Promo', serviceIds: [1, 3] })
  })

  it('promotion mode and resume keep the promotion price, and choice() hands it on', () => {
    s().open({ promotion: { id: 'p1', name: 'Promo', serviceIds: [1, 3], priceCents: 12900, treatments: [relax60, facial] } })
    expect(s().promotion).toEqual({ id: 'p1', name: 'Promo', serviceIds: [1, 3], priceCents: 12900 })
    s().open({
      resume: {
        choice: { location: cde, treatments: [relax60, facial], addons: [], staff: null, promotion: { id: 'p1', name: 'Promo', serviceIds: [1, 3], priceCents: 12900 } },
        date: '2026-12-20',
        time: '10:00',
      },
    })
    expect(s().choice()?.promotion).toEqual({ id: 'p1', name: 'Promo', serviceIds: [1, 3], priceCents: 12900 })
  })

  it('reschedule opens at step 3 and back never goes below 3', () => {
    s().open({
      reschedule: {
        appointmentId: 99,
        choice: { location: cde, treatments: [relax60], addons: [], staff: ana },
      },
    })
    expect(s()).toMatchObject({ mode: 'reschedule', step: 'staff', replaceAppointmentId: 99, staffMode: 'mine' })
    expect(s().staff).toEqual(ana)
    s().back()
    expect(s().step).toBe('staff')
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
      step: 'time',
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
    expect(s()).toMatchObject({ mode: 'promotion', staffMode: 'best', step: 'time', date: null, time: null })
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
  it('next stops at the last step and back at the first', () => {
    for (let i = 0; i < 6; i++) s().next()
    expect(s().step).toBe('time')
    for (let i = 0; i < 6; i++) s().back()
    expect(s().step).toBe('treatment')
    s().goTo('staff')
    expect(s().step).toBe('staff')
  })

  it('with the add-on switch on, a single booking goes through the add-on step', () => {
    const f = FEATURES as { addonsStep: boolean }
    f.addonsStep = true
    try {
      s().next()
      expect(s().step).toBe('addons')
      s().next()
      expect(s().step).toBe('spa')
      s().back()
      expect(s().step).toBe('addons')
    } finally {
      f.addonsStep = false
    }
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

  it('in promotion mode an extra treatment can be added and its length changed; the promotion\'s own stay as they are', () => {
    const facial90 = t(4, 'Facial - 90 min', 90)
    s().open({
      allTreatments: [relax60, relax90, facial, facial90],
      promotion: { id: 'p1', name: 'Promo', serviceIds: [1], treatments: [relax60] },
    })
    // The promotion's treatment keeps its length, and no extra turns into it.
    s().setLength(relax90)
    expect(s().treatments).toEqual([relax60])
    s().addTreatment(facial)
    s().addTreatment(relax60)
    expect(s().treatments).toEqual([relax60, facial])
    s().setLength(facial90)
    expect(s().treatments).toEqual([relax60, facial90])
    expect(s().mode).toBe('promotion')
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

  it('in promotion mode an extra treatment ("Añadir a esa cita") can be removed, the promotion\'s own never', () => {
    s().open({
      resume: {
        choice: {
          location: cde,
          treatments: [relax60, facial, relax90],
          addons: [],
          staff: null,
          promotion: { id: 'p1', name: 'Promo', serviceIds: [1, 3], priceCents: 9900 },
        },
      },
    })
    expect(s().mode).toBe('promotion')
    s().removeTreatment(relax60.id)
    s().removeTreatment(facial.id)
    expect(s().treatments).toEqual([relax60, facial, relax90])
    s().removeTreatment(relax90.id)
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

describe('"Cambiar mi cita": one send, and none after the change', () => {
  /** Rescheduling appointment 99, at step 4 with a time picked. */
  const atStep4 = () => {
    s().open({
      reschedule: { appointmentId: 99, choice: { location: cde, treatments: [relax60], addons: [addonA], staff: ana } },
      entry: 'reschedule',
    })
    s().goTo('time')
    s().setDate('2026-12-20')
    s().setTime('10:00')
  }

  it('hands out the appointment once while it is on the wire', () => {
    atStep4()
    expect(s().beginReschedule()).toBe(99)
    expect(s().beginReschedule()).toBeNull()
    expect(s().rescheduleSending).toBe(99)
  })

  it('a step 4 shown afresh cannot send again while one is on the wire (back, then Siguiente)', () => {
    atStep4()
    expect(s().beginReschedule()).toBe(99)
    s().back() // locked while sending
    expect(s().step).toBe('time')
    s().goTo('staff')
    s().next()
    expect(s().beginReschedule()).toBeNull()
  })

  it('a closed and re-opened panel cannot send again while one is on the wire', () => {
    atStep4()
    expect(s().beginReschedule()).toBe(99)
    s().close()
    atStep4()
    expect(s().beginReschedule()).toBeNull()
  })

  it('after a refusal or a failure the button sends again', () => {
    atStep4()
    expect(s().beginReschedule()).toBe(99)
    s().endReschedule(99, false)
    expect(s()).toMatchObject({ rescheduleSending: null, replaceAppointmentId: 99, rescheduled: false })
    expect(s().beginReschedule()).toBe(99)
  })

  it('after the change: replaceAppointmentId is null, nothing more is sent, back is locked', () => {
    atStep4()
    expect(s().beginReschedule()).toBe(99)
    s().endReschedule(99, true)
    expect(s()).toMatchObject({ rescheduleSending: null, replaceAppointmentId: null, rescheduled: true })
    expect(s().beginReschedule()).toBeNull()
    expect(selectBackLocked(s())).toBe(true)
    s().back()
    expect(s().step).toBe('time')
    // Even a step 4 shown afresh, with the old appointment answered "replaced: false".
    s().goTo('staff')
    s().next()
    expect(s().beginReschedule()).toBeNull()
  })

  it('back is locked while sending and free otherwise', () => {
    atStep4()
    expect(selectBackLocked(s())).toBe(false)
    s().beginReschedule()
    expect(selectBackLocked(s())).toBe(true)
    s().endReschedule(99, false)
    expect(selectBackLocked(s())).toBe(false)
    s().back()
    expect(s().step).toBe('staff')
  })

  it('an answer for another send changes nothing', () => {
    atStep4()
    s().beginReschedule()
    s().endReschedule(42, true)
    expect(s()).toMatchObject({ rescheduleSending: 99, replaceAppointmentId: 99, rescheduled: false })
  })

  it('a change that lands after the panel was opened for something else leaves that panel alone', () => {
    atStep4()
    s().beginReschedule()
    s().open({ treatment: relax60 })
    s().endReschedule(99, true)
    expect(s()).toMatchObject({ mode: 'book', rescheduleSending: null, rescheduled: false })
    expect(selectBackLocked(s())).toBe(false)
  })

  it('a new opening starts unchanged', () => {
    atStep4()
    s().beginReschedule()
    s().endReschedule(99, true)
    atStep4()
    expect(s()).toMatchObject({ replaceAppointmentId: 99, rescheduled: false })
    expect(s().beginReschedule()).toBe(99)
  })

  it('never hands out an appointment outside reschedule mode', () => {
    s().open({ treatment: relax60 })
    expect(s().beginReschedule()).toBeNull()
  })
})

describe('couples state', () => {
  const eligible = [relax60, relax90, facial]
  const setStates = () => {
    s().setLocation(cde, [])
    s().setDate('2026-12-12')
    s().setTime('10:00')
  }

  it('setParty("two") keeps the one chosen treatment when it is eligible, with its minutes', () => {
    s().open({ treatment: relax60 })
    s().setParty('two', eligible)
    expect(s()).toMatchObject({ mode: 'couples', treatments: [relax60], couplesMinutes: 60, companion: null })
  })

  it('setParty("two") empties everything when an add-on was chosen', () => {
    s().open({ treatment: relax60 })
    s().toggleAddon(addonA)
    s().setParty('two', eligible)
    expect(s()).toMatchObject({ mode: 'couples', treatments: [], addons: [], couplesMinutes: null })
  })

  it('setParty("two") empties everything when the treatment is not eligible or there are several', () => {
    s().open({ treatment: relax60 })
    s().setParty('two', [facial])
    expect(s().treatments).toEqual([])
    s().setParty('one', eligible)
    s().open({ treatment: relax60 })
    s().addTreatment(facial)
    s().setParty('two', eligible)
    expect(s().treatments).toEqual([])
  })

  it('setParty clears date, time, staff, notice, askedTime and the couples fields', () => {
    s().open({ treatment: relax60 })
    setStates()
    s().setStaffMode('mine')
    s().setStaff(ana)
    s().setParty('two', eligible)
    s().pickCompanion(facial)
    s().setParty('one', eligible)
    expect(s()).toMatchObject({
      mode: 'book',
      treatments: [],
      addons: [],
      promotion: null,
      staff: null,
      staffMode: null,
      date: null,
      time: null,
      notice: null,
      askedTime: null,
      couplesMinutes: null,
      companion: null,
      companionSame: false,
    })
  })

  it('setParty does nothing when the party is already that one', () => {
    s().open({ treatment: relax60 })
    s().setParty('one', eligible)
    expect(s().treatments).toEqual([relax60])
    s().setParty('two', eligible)
    s().pickCompanion(facial)
    s().setParty('two', eligible)
    expect(s().companion).toEqual(facial)
  })

  it('setParty does nothing in promotion mode', () => {
    s().open({
      promotion: { id: 'p', name: 'Promo', serviceIds: [1], treatments: [relax60] },
    })
    s().setParty('two', eligible)
    expect(s()).toMatchObject({ mode: 'promotion', treatments: [relax60] })
  })

  it('setParty does nothing in reschedule mode', () => {
    s().open({
      reschedule: { appointmentId: 5, choice: { location: cde, treatments: [relax60], addons: [], staff: null } },
    })
    s().setParty('two', eligible)
    expect(s()).toMatchObject({ mode: 'reschedule', treatments: [relax60] })
  })

  it('setCouplesMinutes clears treatments, companion, companionSame, date and time', () => {
    s().open({ couples: { treatment: relax60 } })
    setStates()
    s().setCouplesMinutes(90)
    expect(s()).toMatchObject({
      couplesMinutes: 90,
      treatments: [],
      companion: null,
      companionSame: false,
      date: null,
      time: null,
    })
  })

  it('pickMine sets the one treatment, follows it while companionSame, and clears date and time', () => {
    s().open({ couples: {} })
    s().pickMine(relax60)
    s().pickCompanion('same')
    setStates()
    s().pickMine(facial)
    expect(s()).toMatchObject({ treatments: [facial], companion: facial, companionSame: true, date: null, time: null })
  })

  it('pickMine leaves a separate companion alone', () => {
    s().open({ couples: {} })
    s().pickCompanion(facial)
    s().pickMine(relax60)
    expect(s()).toMatchObject({ treatments: [relax60], companion: facial, companionSame: false })
  })

  it('pickCompanion("same") copies mine and pickCompanion(t) sets a different one, both clearing date and time', () => {
    s().open({ couples: {} })
    s().pickMine(relax60)
    setStates()
    s().pickCompanion('same')
    expect(s()).toMatchObject({ companionSame: true, companion: relax60, date: null, time: null })
    s().setDate('2026-12-12')
    s().pickCompanion(facial)
    expect(s()).toMatchObject({ companionSame: false, companion: facial, date: null, time: null })
    expect(s().treatments).toEqual([relax60])
  })

  it('pickCompanion("same") before mine is picked leaves the companion empty', () => {
    s().open({ couples: {} })
    s().pickCompanion('same')
    expect(s()).toMatchObject({ companionSame: true, companion: null })
  })

  it('next and back skip step 3 in couples mode', () => {
    s().open({ couples: {} })
    s().goTo('spa')
    s().next()
    expect(s().step).toBe('time')
    s().back()
    expect(s().step).toBe('spa')
  })

  it('choice() in couples mode needs the companion, then holds mine, no add-ons, no staff and the companion', () => {
    s().open({ couples: { treatment: relax60 } })
    s().pickCompanion(facial)
    s().setLocation(cde, [])
    s().setDate('2026-12-12')
    s().setTime('10:00')
    expect(s().choice()).toMatchObject({
      treatments: [relax60],
      addons: [],
      staff: null,
      couples: { companion: facial },
    })
    useBookingPanel.setState({ companion: null })
    expect(s().choice()).toBeNull()
  })

  it('open({ couples }) opens couples mode at step 1 and unlocks it', () => {
    s().open({ couples: {} })
    expect(s()).toMatchObject({ mode: 'couples', step: 'treatment', couplesUnlocked: true, treatments: [], companion: null })
  })

  it('open({ couples }) with a 60 or 90 minute treatment picks it for both', () => {
    s().open({ couples: { treatment: relax90 } })
    expect(s()).toMatchObject({
      mode: 'couples',
      treatments: [relax90],
      companion: relax90,
      companionSame: true,
      couplesMinutes: 90,
    })
  })

  it('open({ couples }) with any other length keeps no treatment', () => {
    s().open({ couples: { treatment: t(4, 'Corto', 45) } })
    expect(s()).toMatchObject({ mode: 'couples', treatments: [], companion: null, couplesMinutes: null })
  })

  it('couplesUnlocked stays true after a later open or a reset', () => {
    s().open({ couples: {} })
    s().open({ entry: 'menu' })
    expect(s()).toMatchObject({ mode: 'book', couplesUnlocked: true })
    s().close()
    expect(s().couplesUnlocked).toBe(true)
  })

  describe('dropStaleCouples', () => {
    const resume = () =>
      s().open({
        resume: { choice: { location: cde, treatments: [relax60], addons: [], staff: null, couples: { companion: facial } }, date: '2026-12-12', time: '10:00' },
        entry: 'bag',
      })
    it('the companion stale: step 1, the companion and the time cleared, the booker kept', () => {
      resume()
      s().dropStaleCouples({ mine: false, companion: true, addons: false })
      expect(s()).toMatchObject({ mode: 'couples', step: 'treatment', treatments: [relax60], companion: null, companionSame: false, date: null, time: null })
    })
    it('the booker stale: step 1, the booker cleared, the companion kept', () => {
      resume()
      s().dropStaleCouples({ mine: true, companion: false, addons: false })
      expect(s()).toMatchObject({ mode: 'couples', step: 'treatment', treatments: [], companion: facial, date: null, time: null })
    })
    it('only the add-ons stale: step Complementos, extra and add-ons cleared, treatments kept', () => {
      s().open({
        resume: { choice: { location: cde, treatments: [relax60], addons: [], staff: null, couples: { companion: facial } }, date: '2026-12-12', time: '10:00' },
        entry: 'bag',
      })
      useBookingPanel.setState({ couplesExtra: 15, companionAddonSame: false })
      s().dropStaleCouples({ mine: false, companion: false, addons: true })
      expect(s()).toMatchObject({ step: 'addons', treatments: [relax60], companion: facial, couplesExtra: 0, companionAddon: null, companionAddonSame: true, addons: [], date: null, time: null })
    })
    it('the same treatment on both sides, stale: both cleared', () => {
      s().open({
        resume: { choice: { location: cde, treatments: [relax60], addons: [], staff: null, couples: { companion: relax60 } } },
        entry: 'bag',
      })
      expect(s().companionSame).toBe(true)
      s().dropStaleCouples({ mine: true, companion: true, addons: false })
      expect(s()).toMatchObject({ step: 'treatment', treatments: [], companion: null, companionSame: false })
    })
  })

  it('open({ resume }) with a couples choice unlocks the switch ("Para mí" stays offered after a reload)', () => {
    useBookingPanel.setState({ couplesUnlocked: false })
    s().open({
      resume: { choice: { location: cde, treatments: [relax60], addons: [], staff: null, couples: { companion: facial } } },
      entry: 'bag',
    })
    expect(s().couplesUnlocked).toBe(true)
  })

  it('open({ resume }) with a single choice leaves the switch as it was', () => {
    useBookingPanel.setState({ couplesUnlocked: false })
    s().open({ resume: { choice: { location: cde, treatments: [relax60], addons: [], staff: null } }, entry: 'bag' })
    expect(s().couplesUnlocked).toBe(false)
  })

  it('open({ resume }) with a couples choice restores couples mode at step 4', () => {
    s().open({
      resume: {
        choice: { location: cde, treatments: [relax60], addons: [], staff: null, couples: { companion: facial } },
        date: '2026-12-12',
        time: '10:00',
      },
      entry: 'bag',
    })
    expect(s()).toMatchObject({
      mode: 'couples',
      step: 'time',
      treatments: [relax60],
      companion: facial,
      couplesMinutes: 60,
      companionSame: false,
      date: '2026-12-12',
      time: '10:00',
    })
  })

  it('open({ resume }) with the same treatment for both sets companionSame', () => {
    s().open({
      resume: {
        choice: { location: cde, treatments: [relax90], addons: [], staff: null, couples: { companion: relax90 } },
      },
      entry: 'bag',
    })
    expect(s()).toMatchObject({ mode: 'couples', couplesMinutes: 90, companionSame: true })
  })

  it('setLength, addTreatment, removeTreatment, toggleAddon, setStaffMode and setStaff do nothing in couples mode', () => {
    s().open({ couples: { treatment: relax60 } })
    s().setLength(relax90)
    s().addTreatment(facial)
    s().removeTreatment(1)
    s().toggleAddon(addonA)
    s().setStaffMode('mine')
    s().setStaff(ana)
    expect(s()).toMatchObject({ treatments: [relax60], addons: [], staffMode: null, staff: null })
  })
})

describe('add-ons for two', () => {
  const piedras15 = t(20, 'Extra Piedras Calientes', 15, true)
  const craneo15 = t(21, 'Extra Cráneo Facial', 15, true)
  const other15 = t(22, 'Extra Otro', 15, true)
  const eligible2 = [relax60, relax90, facial]
  const openTwo = () => {
    s().open({ couples: { treatment: relax60 } })
    s().pickCompanion(facial)
  }
  const withExtras = () => {
    openTwo()
    s().setCouplesExtra(15)
    s().pickMineAddon(piedras15)
    s().pickCompanionAddon(craneo15)
  }
  const cleared = { couplesExtra: 0, companionAddon: null, companionAddonSame: true, addons: [] }

  it('open({ couples }) starts with no extra', () => {
    s().open({ couples: { treatment: relax60 } })
    expect(s()).toMatchObject(cleared)
  })

  it('the booker pick feeds the companion while "same"; the companion can differ, and then stays', () => {
    openTwo()
    s().setCouplesExtra(15)
    s().pickMineAddon(piedras15)
    expect(s().addons).toEqual([piedras15])
    expect(s().companionAddon).toEqual(piedras15)
    s().pickCompanionAddon(craneo15)
    expect(s()).toMatchObject({ companionAddonSame: false, companionAddon: craneo15 })
    s().pickMineAddon(other15)
    expect(s().addons).toEqual([other15])
    expect(s().companionAddon).toEqual(craneo15)
    s().pickCompanionAddon('same')
    expect(s()).toMatchObject({ companionAddonSame: true, companionAddon: other15 })
  })

  it('setCouplesExtra clears both add-ons and the time', () => {
    withExtras()
    s().setLocation(cde, [])
    s().setDate('2026-12-12')
    s().setTime('10:00')
    s().setCouplesExtra(10)
    expect(s()).toMatchObject({ ...cleared, couplesExtra: 10, date: null, time: null })
  })

  it.each([
    ['setCouplesMinutes', () => s().setCouplesMinutes(90)],
    ['pickMine', () => s().pickMine(relax90)],
    ['pickCompanion', () => s().pickCompanion(relax60)],
    ['setParty one', () => s().setParty('one', eligible2)],
    ['dropStaleCouples', () => s().dropStaleCouples({ mine: false, companion: true, addons: false })],
  ])('%s clears the extra and both add-ons', (_n, act) => {
    withExtras()
    act()
    expect(s()).toMatchObject(cleared)
  })

  it('setParty two clears them too', () => {
    s().open({})
    useBookingPanel.setState({ couplesExtra: 15, companionAddon: piedras15, companionAddonSame: false })
    s().setParty('two', eligible2)
    expect(s()).toMatchObject(cleared)
  })

  it('toggleAddon still does nothing in couples mode', () => {
    openTwo()
    s().toggleAddon(piedras15)
    expect(s().addons).toEqual([])
  })

  it('setLocation drops the extra with a notice when an add-on is not offered at the new spa', () => {
    openTwo()
    s().setLocation(cde, [])
    s().setCouplesExtra(15)
    s().pickMineAddon(piedras15)
    s().pickCompanionAddon(craneo15)
    s().setLocation(sfc, [piedras15.id])
    expect(s()).toMatchObject({ ...cleared, notice: LOCATION_NOTICE, location: sfc, date: null, time: null })
  })

  it('setLocation keeps both add-ons when both are offered', () => {
    openTwo()
    s().setLocation(cde, [])
    s().setCouplesExtra(15)
    s().pickMineAddon(piedras15)
    s().pickCompanionAddon(craneo15)
    s().setLocation(sfc, [piedras15.id, craneo15.id])
    expect(s()).toMatchObject({ couplesExtra: 15, addons: [piedras15], companionAddon: craneo15, notice: null })
  })

  it('choice() with an extra needs both add-ons', () => {
    openTwo()
    s().setLocation(cde, [])
    s().setCouplesExtra(15)
    s().pickMineAddon(piedras15)
    s().setDate('2026-12-12')
    s().setTime('10:00')
    useBookingPanel.setState({ companionAddon: null })
    expect(s().choice()).toBeNull()
    s().pickCompanionAddon(craneo15)
    expect(s().choice()).toMatchObject({
      treatments: [relax60],
      addons: [piedras15],
      couples: { companion: facial, companionAddon: craneo15 },
    })
  })

  it('choice() without an extra is today\'s object, with no companionAddon key', () => {
    openTwo()
    s().setLocation(cde, [])
    s().setDate('2026-12-12')
    s().setTime('10:00')
    const c = s().choice()
    expect(c).toEqual({
      location: cde,
      treatments: [relax60],
      addons: [],
      staff: null,
      date: '2026-12-12',
      time: '10:00',
      couples: { companion: facial },
    })
    expect('companionAddon' in c!.couples!).toBe(false)
  })

  it('open({ resume }) restores the add-ons, the extra and "same"', () => {
    const base = { location: cde, treatments: [relax60], staff: null }
    s().open({ resume: { choice: { ...base, addons: [piedras15], couples: { companion: facial, companionAddon: piedras15 } } } })
    expect(s()).toMatchObject({ couplesExtra: 15, companionAddonSame: true, addons: [piedras15], companionAddon: piedras15 })
    s().open({ resume: { choice: { ...base, addons: [piedras15], couples: { companion: facial, companionAddon: craneo15 } } } })
    expect(s()).toMatchObject({ couplesExtra: 15, companionAddonSame: false, companionAddon: craneo15 })
    s().open({ resume: { choice: { ...base, addons: [], couples: { companion: facial } } } })
    expect(s()).toMatchObject({ couplesExtra: 0, companionAddon: null, companionAddonSame: false, addons: [] })
  })
})

describe('open on a category', () => {
  it('keeps the category asked for, for the treatment list', () => {
    s().open({ category: 'facial', entry: 'home' })
    expect(s().category).toBe('facial')
    expect(s().step).toBe('treatment')
    expect(s().treatments).toEqual([])
  })

  it('a later open without one forgets it', () => {
    s().open({ category: 'masaje', entry: 'home' })
    s().close()
    s().open({ entry: 'button' })
    expect(s().category).toBeNull()
  })
})
