import { describe, it, expect } from 'vitest'
import { ALLOWED_EVENTS } from './track-events'

describe('ALLOWED_EVENTS', () => {
  it('keeps the homepage strip and sticky button taps', () => {
    expect(ALLOWED_EVENTS.has('home_strip_click')).toBe(true)
    expect(ALLOWED_EVENTS.has('sticky_click')).toBe(true)
  })

  it('still keeps the events recorded before', () => {
    expect(ALLOWED_EVENTS.has('hero_click')).toBe(true)
    expect(ALLOWED_EVENTS.has('booking_start')).toBe(true)
  })

  it('drops anything not listed', () => {
    expect(ALLOWED_EVENTS.has('not_an_event')).toBe(false)
  })
})
