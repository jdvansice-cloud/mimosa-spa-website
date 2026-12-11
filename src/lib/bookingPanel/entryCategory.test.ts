import { describe, it, expect } from 'vitest'
import { matchCategory } from './entryCategory'

const CATEGORIES = ['Faciales', 'Masajes', 'Rituales Mimosa']

describe('matchCategory', () => {
  it('finds the category a key starts, ignoring case and accents', () => {
    expect(matchCategory(CATEGORIES, 'facial')).toBe('Faciales')
    expect(matchCategory(CATEGORIES, 'masaje')).toBe('Masajes')
    expect(matchCategory(CATEGORIES, 'ritual')).toBe('Rituales Mimosa')
    expect(matchCategory(['Masajés'], 'MASAJE')).toBe('Masajés')
  })

  it('answers null when no category starts with the key, or the key is empty', () => {
    expect(matchCategory(CATEGORIES, 'parejas')).toBeNull()
    expect(matchCategory(CATEGORIES, '')).toBeNull()
    expect(matchCategory([], 'facial')).toBeNull()
  })

  it('takes the first match in list order', () => {
    expect(matchCategory(['Masajes Mimosa', 'Masajes'], 'masaje')).toBe('Masajes Mimosa')
  })
})
