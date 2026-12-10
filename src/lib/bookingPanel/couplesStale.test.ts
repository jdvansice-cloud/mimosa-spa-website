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

describe('couplesStalePicks', () => {
  it('both still eligible: nothing is stale', () => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 2 }, main, ticked })).toBeNull()
  })
  it('the booker\'s treatment is no longer ticked', () => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 2 }, main, ticked: ok([2]) })).toEqual({ mine: true, companion: false })
  })
  it('the companion\'s treatment is no longer 60 or 90 minutes', () => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 3 }, main, ticked })).toEqual({ mine: false, companion: true })
  })
  it('a treatment gone from the catalogue is stale', () => {
    expect(couplesStalePicks({ mine: { id: 9 }, companion: { id: 1 }, main, ticked })).toEqual({ mine: true, companion: false })
  })
  it('the same treatment on both sides, now stale: both', () => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 1 }, main, ticked: ok([2]) })).toEqual({ mine: true, companion: true })
  })
  it('nothing ticked at all: both stale', () => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 2 }, main, ticked: ok([]) })).toEqual({ mine: true, companion: true })
  })
  it.each([
    ['the main list is loading', undefined, ticked],
    ['the ticked list is loading', main, undefined],
    ['the main list failed', err, ticked],
    ['the ticked list failed', main, err],
  ])('stays when %s', (_w, m, t) => {
    expect(couplesStalePicks({ mine: { id: 1 }, companion: { id: 3 }, main: m, ticked: t })).toBeNull()
  })
  it('stays when no treatment is picked yet', () => {
    expect(couplesStalePicks({ mine: null, companion: null, main, ticked })).toBeNull()
  })
})
