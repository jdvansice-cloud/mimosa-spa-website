import { describe, expect, it } from 'vitest'
import { panelStepNumber } from './couplesStep'

describe('panelStepNumber', () => {
  it('couples mode shows three steps: 1, 2 and 4 become 1, 2 and 3', () => {
    expect(panelStepNumber('couples', 1)).toEqual({ n: 1, of: 3 })
    expect(panelStepNumber('couples', 2)).toEqual({ n: 2, of: 3 })
    expect(panelStepNumber('couples', 4)).toEqual({ n: 3, of: 3 })
  })

  it('every other mode shows the step of four', () => {
    expect(panelStepNumber('book', 3)).toEqual({ n: 3, of: 4 })
    expect(panelStepNumber('promotion', 1)).toEqual({ n: 1, of: 4 })
    expect(panelStepNumber('reschedule', 4)).toEqual({ n: 4, of: 4 })
  })
})
