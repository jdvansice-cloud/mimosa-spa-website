import { describe, expect, it } from 'vitest'
import type { BagSession } from '@/lib/bag/store'
import { bagOpenMeta, stepConfirmMeta } from './funnelMeta'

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
