import { describe, it, expect } from 'vitest'
import { couplePairs, pairsWithout, companionNameOk, sitePairIds, siteCouplesSeats, linkActions, isCouplesLength, COUPLES_LENGTHS, MAX_PAIR_ATTEMPTS } from './couples'

describe('couples constants', () => {
  it('lengths and attempts', () => {
    expect([...COUPLES_LENGTHS]).toEqual([60, 90])
    expect(MAX_PAIR_ATTEMPTS).toBe(3)
    expect(isCouplesLength(60)).toBe(true)
    expect(isCouplesLength(90)).toBe(true)
    expect(isCouplesLength(75)).toBe(false)
    expect(isCouplesLength('60')).toBe(false)
  })
})

describe('couplePairs', () => {
  it('pairs free therapists able to do each side', () => {
    expect(couplePairs([1, 2, 3], [1, 2], [2, 3])).toEqual([[1, 2], [1, 3], [2, 3]])
    expect(couplePairs([5], [5], [5])).toEqual([])
    expect(couplePairs([1, 2], [1, 2], [1, 2])).toEqual([[1, 2], [2, 1]])
    expect(couplePairs([1, 1, 2], [1], [2])).toEqual([[1, 2]])
    expect(couplePairs([], [1], [2])).toEqual([])
  })
})

describe('pairsWithout', () => {
  it('drops pairs using a refused therapist in either seat', () => {
    expect(pairsWithout([[1, 2], [1, 3], [2, 3]], new Set([1]))).toEqual([[2, 3]])
    expect(pairsWithout([[1, 2], [2, 1]], new Set([2]))).toEqual([])
  })
})

describe('companionNameOk', () => {
  it('normalises and accepts', () => {
    expect(companionNameOk('  María   José ')).toBe('María José')
    expect(companionNameOk("O'Neil-Smith Jr.")).toBe("O'Neil-Smith Jr.")
    expect(companionNameOk('Ana\nBeatriz')).toBe('Ana Beatriz')
    expect(companionNameOk('a'.repeat(60))).toBe('a'.repeat(60))
    expect(companionNameOk('D’Arcy')).toBe('D’Arcy')
  })
  it('rejects', () => {
    for (const bad of ['', '   ', 'Ana3', '😀', 'a'.repeat(61), '-.', null, 12, 'Ana <b>']) {
      expect(companionNameOk(bad)).toBeNull()
    }
  })
})

describe('sitePairIds', () => {
  const pair = {
    confirmation_number: 'MIM-ABC', is_couples: true, mindbody_appointment_ids: ['11', 12],
    services: [{ sessionTypeId: 1, seat: 'booker' }, { sessionTypeId: 1, seat: 'companion' }],
  }
  it('recognises a pair the site made', () => {
    expect(sitePairIds(pair)).toEqual([11, 12])
  })
  it('refuses everything else', () => {
    expect(sitePairIds({ ...pair, confirmation_number: 'MB-123' })).toBeNull()
    expect(sitePairIds({ ...pair, is_couples: false })).toBeNull()
    expect(sitePairIds({ ...pair, mindbody_appointment_ids: [11, 12, 13] })).toBeNull()
    expect(sitePairIds({ ...pair, services: [{ sessionTypeId: 1 }, { sessionTypeId: 2 }] })).toBeNull()
    expect(sitePairIds({ ...pair, services: null })).toBeNull()
    expect(sitePairIds(null)).toBeNull()
  })
})

describe('site couples rows by seat', () => {
  const svc = (...seats: string[]) => seats.map((seat) => ({ sessionTypeId: 1, seat }))
  const four = {
    confirmation_number: 'MIM-ABC', is_couples: true, mindbody_appointment_ids: [1, 2, 3, 4],
    services: svc('booker', 'booker', 'companion', 'companion'), status: 'confirmed',
  }
  const two = { ...four, mindbody_appointment_ids: [1, 2], services: svc('booker', 'companion') }

  it('siteCouplesSeats groups ids by seat, treatment first', () => {
    expect(siteCouplesSeats(four)).toEqual({ booker: [1, 2], companion: [3, 4] })
    expect(siteCouplesSeats(two)).toEqual({ booker: [1], companion: [2] })
  })
  it('siteCouplesSeats refuses what is not such a row', () => {
    expect(siteCouplesSeats({ ...four, mindbody_appointment_ids: [1, 2, 3] })).toBeNull()
    expect(siteCouplesSeats({ ...four, mindbody_appointment_ids: [1, 2, 3, 4, 5, 6] })).toBeNull()
    expect(siteCouplesSeats({ ...four, confirmation_number: 'MB-1' })).toBeNull()
    expect(siteCouplesSeats({ ...four, is_couples: false })).toBeNull()
    expect(siteCouplesSeats({ ...four, services: svc('booker', 'booker', 'booker', 'companion') })).toBeNull()
  })
  it('siteCouplesSeats refuses ids that do not match the services count', () => {
    expect(siteCouplesSeats({ ...two, services: svc('booker', 'companion', 'booker') })).toBeNull()
    expect(siteCouplesSeats({ ...four, services: svc('booker', 'companion') })).toBeNull()
  })
  it('sitePairIds gives the two treatments of a 4-id row', () => {
    expect(sitePairIds(four)).toEqual([1, 3])
  })
  it('linkActions on a single MIM- row', () => {
    const single = { confirmation_number: 'MIM-S', is_couples: false, mindbody_appointment_ids: [10, 11], services: [{}, {}], status: 'confirmed' }
    expect(linkActions(single, 10)).toEqual({ required: [10], others: [11] })
    expect(linkActions(single, 11)).toEqual({ required: [11], others: [10] })
    expect(linkActions(single, 99)).toBeNull()
  })
  it('linkActions on couples rows', () => {
    expect(linkActions(four, 1)).toEqual({ required: [1, 3], others: [2, 4] })
    expect(linkActions(four, 2)).toEqual({ required: [2, 1, 3], others: [4] })
    expect(linkActions(two, 2)).toEqual({ required: [2, 1], others: [] })
  })
  it('linkActions is null for other rows and malformed couples rows', () => {
    expect(linkActions({ ...four, confirmation_number: 'MB-1' }, 1)).toBeNull()
    expect(linkActions({ ...four, status: 'failed' }, 1)).toBeNull()
    expect(linkActions(null, 1)).toBeNull()
    expect(linkActions({ ...four, services: svc('booker', 'booker', 'booker', 'companion') }, 1)).toBeNull()
  })
  it('linkActions reads digit-string ids', () => {
    expect(linkActions({ ...four, mindbody_appointment_ids: ['1', '2', '3', '4'] }, 4)).toEqual({ required: [4, 3, 1], others: [2] })
  })
})
