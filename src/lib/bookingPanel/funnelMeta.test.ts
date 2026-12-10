import { describe, expect, it } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { addonsStepMeta, bagOpenMeta, stepConfirmMeta } from './funnelMeta'
import type { PanelTreatment } from './types'

const choices = { online: true, spa: true, reason: null } as never

describe('stepConfirmMeta', () => {
  it('a single appointment keeps exactly the three keys', () => {
    expect(stepConfirmMeta({ online: true, spa: false, reason: 'peak' } as never, false)).toStrictEqual({
      online: true,
      spa: false,
      reason: 'peak',
    })
  })
  it('a couples appointment adds mode couples', () => {
    expect(stepConfirmMeta(choices, true)).toMatchObject({ mode: 'couples' })
  })
})

describe('bagOpenMeta', () => {
  const svc = (id: number) => ({ sessionTypeId: id, name: `S${id}`, priceCents: 5000 })
  const single = { services: [svc(1)] } as unknown as BagSession
  const couple = {
    services: [svc(1)],
    couples: { companionService: svc(2) },
  } as unknown as BagSession

  it('a single session counts its services and has no mode', () => {
    expect(bagOpenMeta(single, 2, 1000)).toStrictEqual({ services: 1, giftCards: 2, valueCents: 1000 })
  })
  it('no session counts zero', () => {
    expect(bagOpenMeta(null, 0, 0)).toStrictEqual({ services: 0, giftCards: 0, valueCents: 0 })
  })
  it('a couples session counts both treatments and carries the mode', () => {
    expect(bagOpenMeta(couple, 0, 1000)).toStrictEqual({ services: 2, giftCards: 0, valueCents: 1000, mode: 'couples' })
  })
})

describe('addonsStepMeta', () => {
  const add = (id: number, minutes: number): PanelTreatment => ({
    id,
    name: `Extra ${id}`,
    durationMinutes: minutes,
    priceCents: 1500,
    isAddon: true,
  })
  it('nothing picked', () => {
    expect(addonsStepMeta([], null)).toStrictEqual({ count: 0, minutes: 0 })
  })
  it('two add-ons add their minutes', () => {
    expect(addonsStepMeta([add(1, 10), add(2, 15)], null)).toStrictEqual({ count: 2, minutes: 25 })
  })
  it('for two: both add-ons count, the minutes once', () => {
    expect(addonsStepMeta([add(1, 15)], { companionAddon: add(2, 15) })).toStrictEqual({
      count: 2,
      minutes: 15,
      mode: 'couples',
    })
  })
  it('for two with nothing', () => {
    expect(addonsStepMeta([], { companionAddon: null })).toStrictEqual({ count: 0, minutes: 0, mode: 'couples' })
  })
})
