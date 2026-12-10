import { describe, it, expect } from 'vitest'
import { couplePairs, pairsWithout, companionNameOk, sitePairIds, isCouplesLength, COUPLES_LENGTHS, MAX_PAIR_ATTEMPTS } from './couples'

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
