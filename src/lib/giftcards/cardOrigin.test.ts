import { describe, it, expect } from 'vitest'
import { originLabel } from './cardOrigin'

const configs = [
  { id: 'cfg-cde', location_name: 'Mimosa Spa | Costa del Este' },
  { id: 'cfg-sf', location_name: 'Mimosa Spa | San Francisco' },
  { id: 'cfg-online', location_name: 'Online' },
]

describe('originLabel', () => {
  it('names the branch a series belongs to', () => {
    expect(originLabel('cfg-cde', configs, 'cfg-online')).toBe('Mimosa Spa | Costa del Este')
  })

  it('calls the shop series Online whatever its row is named', () => {
    expect(originLabel('cfg-sf', configs, 'cfg-sf')).toBe('Online')
    expect(originLabel('cfg-online', [], 'cfg-online')).toBe('Online')
  })

  it('says Sin sede for a card with no series or an unknown one', () => {
    expect(originLabel(null, configs, 'cfg-online')).toBe('Sin sede')
    expect(originLabel('cfg-gone', configs, 'cfg-online')).toBe('Sin sede')
  })

  it('does not take null for the shop series when the shop has none', () => {
    expect(originLabel(null, configs, null)).toBe('Sin sede')
  })
})
