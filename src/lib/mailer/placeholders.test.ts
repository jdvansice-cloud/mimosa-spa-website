import { describe, it, expect } from 'vitest'
import { isFillerBirthDate, isPlaceholderEmail } from './placeholders'

describe('isPlaceholderEmail', () => {
  it('flags placeholder addresses', () => {
    for (const e of ['editar.correo@hotmail.com', 'editarcorreo@gmail.com', 'editar.correo2@hotmail.com', 'noemail@gmail.com', 'sin.correo@hotmail.com', 'sincorreo@x.com', 'No.Email@Gmail.com'])
      expect(isPlaceholderEmail(e)).toBe(true)
  })
  it('leaves real addresses alone', () => {
    for (const e of ['ana@gmail.com', 'editorial@revista.com', 'correo.ana@gmail.com'])
      expect(isPlaceholderEmail(e)).toBe(false)
  })
})

// Of 1,626 birth dates in Mindbody (Dec 12 2026), 741 share the record's
// creation month and day (609 of them in the year 2000) and 143 fall within
// 3 years of the record's creation: dates the desks type to fill the field.
describe('isFillerBirthDate', () => {
  const CREATED = '2019-06-14T10:32:00'

  it('a birth year at or after the creation year minus 3 is a filler (a child, or the record\'s own year)', () => {
    expect(isFillerBirthDate('2016-03-02', CREATED)).toBe(true) // exactly 3 years before
    expect(isFillerBirthDate('2018-11-30', CREATED)).toBe(true)
    expect(isFillerBirthDate('2019-06-14', CREATED)).toBe(true) // the creation date itself
    expect(isFillerBirthDate('2021-01-01', CREATED)).toBe(true) // after the record was made
  })

  it('four years or more before the creation year is real', () => {
    expect(isFillerBirthDate('2015-12-31', CREATED)).toBe(false)
    expect(isFillerBirthDate('1985-03-02', CREATED)).toBe(false)
  })

  it('the year 2000 on the creation month and day is a filler', () => {
    expect(isFillerBirthDate('2000-06-14', CREATED)).toBe(true)
  })

  it('the year 2000 on another day is real', () => {
    expect(isFillerBirthDate('2000-06-15', CREATED)).toBe(false)
    expect(isFillerBirthDate('2000-07-14', CREATED)).toBe(false)
  })

  it('the creation month and day in any year is a filler (reception copied the day the record was made)', () => {
    expect(isFillerBirthDate('1987-06-14', CREATED)).toBe(true)
    expect(isFillerBirthDate('2001-06-14', CREATED)).toBe(true)
  })

  it('reads a creation date with or without a time, and a birth date with a time', () => {
    expect(isFillerBirthDate('2000-06-14', '2019-06-14')).toBe(true)
    expect(isFillerBirthDate('2000-06-14T00:00:00', CREATED)).toBe(true)
    expect(isFillerBirthDate('1987-06-15', '2019-06-14 10:32:00')).toBe(false)
    expect(isFillerBirthDate('1987-06-14', '2019-06-14 10:32:00')).toBe(true)
  })

  it('with no creation date (unknown), nothing is a filler', () => {
    expect(isFillerBirthDate('2000-06-14', null)).toBe(false)
    expect(isFillerBirthDate('2024-01-01', undefined)).toBe(false)
    expect(isFillerBirthDate('2024-01-01', 'not a date')).toBe(false)
  })

  it('with no birth date, or one that is not a date, nothing is a filler', () => {
    expect(isFillerBirthDate(null, CREATED)).toBe(false)
    expect(isFillerBirthDate('', CREATED)).toBe(false)
    expect(isFillerBirthDate('14/06/2019', CREATED)).toBe(false)
  })
})
