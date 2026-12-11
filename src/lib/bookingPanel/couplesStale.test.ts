import { describe, expect, it } from 'vitest'
import type { Resource } from './resourceCache'
import { couplesStalePicks } from './couplesStale'
import type { ServiceRow } from './services'

const row = (id: number, durationMinutes = 60, isAddon = false): ServiceRow => ({
  id,
  name: `T${id}`,
  durationMinutes,
  priceCents: 5000,
  isAddon,
  category: '',
  description: '',
})
const ok = <T,>(value: T): Resource<T> => ({ status: 'ok', value })
const main = ok([row(1), row(2, 90), row(3, 45), row(4, 60, true)])
const ticked = ok([1, 2, 3, 4])
const err: Resource<never> = { status: 'error' }
const none = { mineAddon: null, companionAddon: null, addons: undefined }
const addonList = ok([row(148, 20, true), row(149, 30, true)])
const a148 = { id: 148, durationMinutes: 20 }

describe('couplesStalePicks', () => {
  it('both still eligible: nothing is stale', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 2, durationMinutes: 90 }, main, ticked })).toBeNull()
  })
  it('the booker\'s treatment is no longer ticked', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 2, durationMinutes: 90 }, main, ticked: ok([2]) })).toEqual({ mine: true, companion: false, addons: false })
  })
  it('the companion\'s treatment is no longer 60 or 90 minutes', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 3, durationMinutes: 45 }, main, ticked })).toEqual({ mine: false, companion: true, addons: false })
  })
  it('a treatment gone from the catalogue is stale', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 9, durationMinutes: 60 }, companion: { id: 1, durationMinutes: 60 }, main, ticked })).toEqual({ mine: true, companion: false, addons: false })
  })
  it('the same treatment on both sides, now stale: both', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 1, durationMinutes: 60 }, main, ticked: ok([2]) })).toEqual({ mine: true, companion: true, addons: false })
  })
  it('nothing ticked at all: both stale', () => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 2, durationMinutes: 90 }, main, ticked: ok([]) })).toEqual({ mine: true, companion: true, addons: false })
  })
  it.each([
    ['the main list is loading', undefined, ticked],
    ['the ticked list is loading', main, undefined],
    ['the main list failed', err, ticked],
    ['the ticked list failed', main, err],
  ])('stays when %s', (_w, m, t) => {
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 3, durationMinutes: 45 }, main: m, ticked: t })).toBeNull()
  })
  it('stays when no treatment is picked yet', () => {
    expect(couplesStalePicks({ ...none, mine: null, companion: null, main, ticked })).toBeNull()
  })
  it('the same id with 60 stored against 90 in the catalogue is stale (the 60/90 loop)', () => {
    const moved = ok([row(1, 90), row(2, 90)])
    expect(couplesStalePicks({ ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 2, durationMinutes: 90 }, main: moved, ticked })).toEqual({ mine: true, companion: false, addons: false })
  })
  describe('add-ons', () => {
    const base = { ...none, mine: { id: 1, durationMinutes: 60 }, companion: { id: 2, durationMinutes: 90 }, main, ticked }
    it('an add-on gone from the spa list is stale', () => {
      expect(couplesStalePicks({ ...base, mineAddon: a148, addons: ok([row(149, 30, true)]) })).toEqual({ mine: false, companion: false, addons: true })
    })
    it('an add-on whose minutes moved (15 stored, 20 now) is stale', () => {
      expect(couplesStalePicks({ ...base, mineAddon: { id: 148, durationMinutes: 15 }, addons: addonList })).toEqual({ mine: false, companion: false, addons: true })
    })
    it('the companion\'s add-on is checked too', () => {
      expect(couplesStalePicks({ ...base, mineAddon: a148, companionAddon: { id: 149, durationMinutes: 25 }, addons: addonList })).toEqual({ mine: false, companion: false, addons: true })
    })
    it('two add-ons of different minutes are stale', () => {
      expect(couplesStalePicks({ ...base, mineAddon: a148, companionAddon: { id: 149, durationMinutes: 30 }, addons: addonList })).toEqual({ mine: false, companion: false, addons: true })
    })
    it('no add-on chosen and the list undefined: answers from main and ticked alone', () => {
      expect(couplesStalePicks({ ...base, ticked: ok([2]) })).toEqual({ mine: true, companion: false, addons: false })
    })
    it('an add-on chosen while its list loads or failed: null', () => {
      expect(couplesStalePicks({ ...base, mineAddon: a148, addons: undefined })).toBeNull()
      expect(couplesStalePicks({ ...base, mineAddon: a148, addons: err })).toBeNull()
    })
    it('all good: null', () => {
      expect(couplesStalePicks({ ...base, mineAddon: a148, companionAddon: a148, addons: addonList })).toBeNull()
    })
  })
})
