import { describe, it, expect } from 'vitest'
import { stickyHiddenOnPath, stickyVisible } from './stickyBar'

describe('stickyHiddenOnPath', () => {
  it.each([
    ['/es/reservar', true],
    ['/es/reservar?serviceId=1', true],
    ['/es/reservar/paso', true],
    ['/en/reservar#top', true],
    ['/es/giftcards', true],
    ['/es/giftcards/', true],
    ['/es/giftcards/otro', false],
    ['/es/menu/giftcards', false],
    ['/en/checkout', true],
    ['/en/checkout/gracias', true],
    ['/es', false],
    ['/es/menu/corporales', false],
  ])('%s -> %s', (path, expected) => {
    expect(stickyHiddenOnPath(path)).toBe(expected)
  })
})

describe('stickyVisible', () => {
  const base = { pathname: '/es/menu', panelOpen: false, bagOpen: false, hideMarkerInView: false }
  it('is visible by default', () => expect(stickyVisible(base)).toBe(true))
  it('hides when the panel is open', () => expect(stickyVisible({ ...base, panelOpen: true })).toBe(false))
  it('hides when the bag is open', () => expect(stickyVisible({ ...base, bagOpen: true })).toBe(false))
  it('hides while a marker is in view', () => expect(stickyVisible({ ...base, hideMarkerInView: true })).toBe(false))
  it('hides on booking pages', () => expect(stickyVisible({ ...base, pathname: '/es/reservar' })).toBe(false))
})
