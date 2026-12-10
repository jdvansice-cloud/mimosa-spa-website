import { describe, it, expect } from 'vitest'
import { lengthStem, lengthOptions } from './lengths'
import type { PanelTreatment } from './types'

const t = (id: number, name: string, durationMinutes: number, isAddon = false): PanelTreatment => ({
  id,
  name,
  durationMinutes,
  priceCents: 1000,
  isAddon,
})

describe('lengthStem', () => {
  it('strips the minutes part in its usual forms', () => {
    expect(lengthStem('Mimosa Relax - 60 min')).toBe('mimosa relax')
    expect(lengthStem('Facial de Limpieza Express  - 30 min')).toBe('facial de limpieza express')
    expect(lengthStem('Liberador de Tension 30 min')).toBe('liberador de tension')
    expect(lengthStem('Hidratacion Corporal (15 min)')).toBe('hidratacion corporal')
    expect(lengthStem('Aromaterapia - 50min')).toBe('aromaterapia')
  })
  it('ignores accents and keeps other hyphens', () => {
    expect(lengthStem('Escape Indú - 90 min')).toBe(lengthStem('Escape Indu - 60 min'))
    expect(lengthStem('Facial Anti-age')).toBe('facial anti-age')
  })
})

describe('lengthOptions', () => {
  const all = [
    t(51, 'Mimosa Relax - 90 min', 90),
    t(49, 'Mimosa Relax - 60 min', 60),
    t(52, 'Mimosa Profundo - 60 min', 60),
    t(60, 'Masaje Oriental de Pies - 30 min', 30),
    t(61, 'Masaje Oriental de Pies en camilla - 30 min', 30),
    t(70, 'Mimosa Relax - 30 min', 30, true),
  ]
  it('returns same-stem versions by duration, never add-ons or other treatments', () => {
    expect(lengthOptions(all[0], all).map((x) => x.id)).toEqual([49, 51])
  })
  it('does not mix a stem that merely starts the same', () => {
    expect(lengthOptions(all[3], all).map((x) => x.id)).toEqual([60])
  })
})
