import { describe, expect, it } from 'vitest'
import { PRINT_SWITCHES } from './printSwitches'

describe('PRINT_SWITCHES', () => {
  it('offers only what the label draws: amount, message and treatments', () => {
    expect(PRINT_SWITCHES.map(s => s.key)).toEqual(['print_amount', 'print_message', 'print_treatments'])
  })

  it('does not offer the recipient, which the label never prints', () => {
    expect(PRINT_SWITCHES.map(s => s.key as string)).not.toContain('print_recipient')
    expect(PRINT_SWITCHES.map(s => s.label).join(' ')).not.toMatch(/destinatario/i)
  })
})
