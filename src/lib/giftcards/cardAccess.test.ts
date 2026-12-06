import { describe, it, expect } from 'vitest'
import { mayDoCardAction, type CardAction, type CardRef } from './cardAccess'

const ALL: CardAction[] = ['view', 'print', 'sync', 'resend', 'edit', 'void', 'delete', 'mark_sold', 'print_options']
const SHARED: CardAction[] = ['view', 'print', 'sync', 'resend']
const OWN_ONLY: CardAction[] = ['edit', 'void', 'delete', 'mark_sold']

const own: CardRef = { gift_card_serial_config_id: 'cfg-sf' }
const foreign: CardRef = { gift_card_serial_config_id: 'cfg-cde' }
const noSeries: CardRef = { gift_card_serial_config_id: null }
const desk = { locationConfigId: 'cfg-sf' }

describe('mayDoCardAction', () => {
  it('lets a full admin do everything on any card', () => {
    for (const card of [own, foreign, noSeries]) {
      for (const action of ALL) expect(mayDoCardAction({ locationConfigId: null }, card, action)).toBe(true)
    }
  })

  it('lets a desk do everything on its own card', () => {
    for (const action of ALL) expect(mayDoCardAction(desk, own, action)).toBe(true)
  })

  it('lets a desk view, print, sync and resend any card', () => {
    for (const card of [foreign, noSeries]) {
      for (const action of SHARED) expect(mayDoCardAction(desk, card, action)).toBe(true)
    }
  })

  it('never lets a desk edit, void, delete or mark sold a card that is not its own, nor one with no series', () => {
    for (const card of [foreign, noSeries]) {
      for (const action of OWN_ONLY) expect(mayDoCardAction(desk, card, action)).toBe(false)
    }
  })

  it('lets a desk change the print options of a foreign card only while it is the pick-up spa and the card is not delivered', () => {
    const pickup = { ...foreign, pickup_config_id: 'cfg-sf', pickup_delivered_at: null }

    expect(mayDoCardAction(desk, pickup, 'print_options')).toBe(true)
    expect(mayDoCardAction(desk, { ...pickup, pickup_delivered_at: '2026-12-05T10:00:00Z' }, 'print_options')).toBe(false)
    expect(mayDoCardAction(desk, { ...pickup, pickup_config_id: 'cfg-cde' }, 'print_options')).toBe(false)
    expect(mayDoCardAction(desk, { ...pickup, pickup_config_id: null }, 'print_options')).toBe(false)
  })

  it('treats a card without the pick-up fields as not a pick-up card', () => {
    expect(mayDoCardAction(desk, foreign, 'print_options')).toBe(false)
    expect(mayDoCardAction(desk, noSeries, 'print_options')).toBe(false)
  })

  it('does not let a pick-up grant more than the print options', () => {
    const pickup = { ...foreign, pickup_config_id: 'cfg-sf', pickup_delivered_at: null }

    for (const action of OWN_ONLY) expect(mayDoCardAction(desk, pickup, action)).toBe(false)
  })
})
