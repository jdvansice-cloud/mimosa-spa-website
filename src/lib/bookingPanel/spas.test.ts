import { beforeEach, describe, expect, it } from 'vitest'
import {
  KNOWN_SPAS,
  addonSpaId,
  chooseSpa,
  fallbackOfferIds,
  parseRememberedSpa,
  spasOffering,
  toPanelSpas,
} from './spas'
import { LOCATION_NOTICE, useBookingPanel } from './store'
import type { PanelTreatment } from './types'

const cde = KNOWN_SPAS[0]
const sfc = KNOWN_SPAS[1]

describe('KNOWN_SPAS', () => {
  it('are Costa del Este (1) and San Francisco (2), keyed to the home.locations messages', () => {
    expect(KNOWN_SPAS).toEqual([
      { id: 1, name: 'Costa del Este', messageKey: 'costaDelEste' },
      { id: 2, name: 'San Francisco', messageKey: 'sanFrancisco' },
    ])
  })
})

describe('toPanelSpas', () => {
  it('keeps the bookable spas from the locations answer, with its names, in id order', () => {
    expect(
      toPanelSpas([
        { Id: 98, Name: 'Online' },
        { Id: 2, Name: 'San Francisco' },
        { Id: 1, Name: 'Costa del Este' },
      ]),
    ).toEqual([cde, sfc])
  })

  it('falls back to the known name when the answer has none', () => {
    expect(toPanelSpas([{ Id: 2, Name: '' }])).toEqual([sfc])
  })

  it('answers the known spas when the answer is unusable or names no bookable spa', () => {
    expect(toPanelSpas(undefined)).toEqual(KNOWN_SPAS)
    expect(toPanelSpas([{ Id: 98, Name: 'Online' }])).toEqual(KNOWN_SPAS)
  })
})

describe('parseRememberedSpa', () => {
  it('reads a known spa id and nothing else', () => {
    expect(parseRememberedSpa('2')).toBe(2)
    expect(parseRememberedSpa('1')).toBe(1)
    expect(parseRememberedSpa('98')).toBeNull()
    expect(parseRememberedSpa('abc')).toBeNull()
    expect(parseRememberedSpa(null)).toBeNull()
  })
})

describe('addonSpaId', () => {
  it('is the chosen spa, else the remembered one, else Costa del Este', () => {
    expect(addonSpaId(2, 1)).toBe(2)
    expect(addonSpaId(null, 2)).toBe(2)
    expect(addonSpaId(null, null)).toBe(1)
  })
})

describe('spasOffering', () => {
  it('keeps a spa until its list is known, then only if it offers every treatment', () => {
    expect(spasOffering(KNOWN_SPAS, [49, 51], { 1: [49, 51, 52], 2: [49] })).toEqual([cde])
    expect(spasOffering(KNOWN_SPAS, [49], { 1: undefined, 2: [49] })).toEqual([cde, sfc])
  })

  it('never leaves the step empty', () => {
    expect(spasOffering(KNOWN_SPAS, [77], { 1: [49], 2: [49] })).toEqual(KNOWN_SPAS)
  })
})

describe('chooseSpa', () => {
  const relax: PanelTreatment = { id: 49, name: 'Relax', durationMinutes: 60, priceCents: 7900, isAddon: false }
  const exfo: PanelTreatment = { id: 10, name: 'Exfoliación', durationMinutes: 20, priceCents: 2900, isAddon: true }
  const s = () => useBookingPanel.getState()

  beforeEach(() => {
    s().open({ treatment: relax })
    s().toggleAddon(exfo)
  })

  it('first choice of the spa the add-ons came from keeps them, no notice', () => {
    chooseSpa(s(), cde, [], cde)
    expect(s().location).toEqual({ id: 1, name: 'Costa del Este' })
    expect(s().addons).toEqual([exfo])
    expect(s().notice).toBeNull()
  })

  it('first choice of another spa drops the add-ons it does not offer, with the notice', () => {
    chooseSpa(s(), sfc, [11], cde)
    expect(s().location).toEqual({ id: 2, name: 'San Francisco' })
    expect(s().addons).toEqual([])
    expect(s().notice).toBe(LOCATION_NOTICE)
  })

  it('first choice of another spa that offers them keeps them, no notice', () => {
    chooseSpa(s(), sfc, [10], cde)
    expect(s().addons).toEqual([exfo])
    expect(s().notice).toBeNull()
  })

  it('a later change is the store’s own setLocation', () => {
    chooseSpa(s(), sfc, [10], cde)
    chooseSpa(s(), cde, [], sfc)
    expect(s().location?.id).toBe(1)
    expect(s().addons).toEqual([])
    expect(s().notice).toBe(LOCATION_NOTICE)
  })
})

describe('fallbackOfferIds (the add-on list failed to load)', () => {
  const a = { id: 11 } as PanelTreatment
  const b = { id: 22 } as PanelTreatment
  it('single: the picked add-ons, as before', () =>
    expect(fallbackOfferIds({ addons: [a], companionAddon: null })).toEqual([11]))
  it('two: the booker’s and the companion’s add-on both stay', () =>
    expect(fallbackOfferIds({ addons: [a], companionAddon: b })).toEqual([11, 22]))
  it('two with the same add-on: listed once', () =>
    expect(fallbackOfferIds({ addons: [a], companionAddon: a })).toEqual([11]))
})
