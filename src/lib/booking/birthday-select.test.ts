import { describe, it, expect } from 'vitest'
import { selectBirthdayClients, type BirthdayCandidate } from './birthday-select'

function row(over: Partial<BirthdayCandidate> & { id: string }): BirthdayCandidate {
  return {
    first_name: 'Ana',
    email: null,
    phone: '66000000',
    birth_date: '1980-09-24',
    creation_date: '2019-03-05T10:00:00',
    ...over,
  }
}

describe('selectBirthdayClients', () => {
  it('skips a record whose birth month/day equals its creation month/day (Mindbody placeholder)', () => {
    // Real case: "Jeam Caraballo" created 2015-09-24 with birth_date 2000-09-24
    const kept = selectBirthdayClients([
      row({ id: '100003344', first_name: 'Jeam', birth_date: '2000-09-24', creation_date: '2015-09-24T00:00:00' }),
    ])
    expect(kept).toEqual([])
  })

  it('keeps a record whose birth date differs from its creation date', () => {
    const real = row({ id: '100000707', birth_date: '1976-09-24', creation_date: '2014-06-26T00:00:00' })
    expect(selectBirthdayClients([real])).toEqual([real])
  })

  it('skips a birth year within 3 years of the record\'s creation (a filler, not a client\'s birthday)', () => {
    const kept = selectBirthdayClients([
      row({ id: '7', birth_date: '2023-09-24', creation_date: '2025-02-03T11:00:00' }),
    ])
    expect(kept).toEqual([])
  })

  it('keeps a record with no creation date, since it cannot be judged', () => {
    const unknown = row({ id: '1', creation_date: null })
    expect(selectBirthdayClients([unknown])).toEqual([unknown])
  })

  it('keeps only one record per phone, comparing phones after normalisation', () => {
    const a = row({ id: '100004194', phone: '50766794835' })
    const b = row({ id: '100025624', phone: '66794835' })
    const kept = selectBirthdayClients([a, b])
    expect(kept).toHaveLength(1)
    expect(kept[0].id).toBe('100004194')
  })

  it('does not de-duplicate records that have no usable phone', () => {
    const a = row({ id: '1', phone: null, email: 'a@example.com' })
    const b = row({ id: '2', phone: '', email: 'b@example.com' })
    expect(selectBirthdayClients([a, b])).toHaveLength(2)
  })
})
