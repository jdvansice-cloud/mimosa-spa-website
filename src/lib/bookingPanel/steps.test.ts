import { describe, expect, it } from 'vitest'
import { panelSteps, shownStep, stepAfter, stepBefore, stepCounter } from './steps'

describe('panelSteps', () => {
  it('book and promotion: treatment, [addons], spa, staff, time', () => {
    expect(panelSteps('book', false)).toEqual(['treatment', 'spa', 'staff', 'time'])
    expect(panelSteps('book', true)).toEqual(['treatment', 'addons', 'spa', 'staff', 'time'])
    expect(panelSteps('promotion', true)).toEqual(['treatment', 'addons', 'spa', 'staff', 'time'])
  })

  it('couples has no therapist step', () => {
    expect(panelSteps('couples', true)).toEqual(['treatment', 'addons', 'spa', 'time'])
    expect(panelSteps('couples', false)).toEqual(['treatment', 'addons', 'spa', 'time']) // couples always has it
  })
})

describe('shownStep', () => {
  it('a step the mode lacks shows the next one it has', () => {
    expect(shownStep('couples', 'staff', false)).toBe('time')
    expect(shownStep('book', 'addons', false)).toBe('spa')
  })

  it('a step the mode has shows itself', () => {
    expect(shownStep('book', 'addons', true)).toBe('addons')
    expect(shownStep('couples', 'spa', false)).toBe('spa')
  })

  it('reschedule never shows before staff', () => {
    expect(shownStep('reschedule', 'treatment', true)).toBe('staff')
    expect(shownStep('reschedule', 'spa', false)).toBe('staff')
    expect(shownStep('reschedule', 'time', false)).toBe('time')
  })
})

describe('stepAfter / stepBefore', () => {
  it('moves along the steps the mode has; the last and the first stay', () => {
    expect(stepAfter('book', 'treatment', false)).toBe('spa')
    expect(stepAfter('book', 'treatment', true)).toBe('addons')
    expect(stepAfter('couples', 'treatment', false)).toBe('addons')
    expect(stepAfter('couples', 'spa', false)).toBe('time')
    expect(stepAfter('book', 'time', true)).toBe('time')
    expect(stepBefore('couples', 'time', false)).toBe('spa')
    expect(stepBefore('couples', 'spa', false)).toBe('addons')
    expect(stepBefore('book', 'spa', true)).toBe('addons')
    expect(stepBefore('book', 'spa', false)).toBe('treatment')
    expect(stepBefore('book', 'treatment', true)).toBe('treatment')
  })

  it('reschedule back stops at staff', () => {
    expect(stepBefore('reschedule', 'staff', true)).toBe('staff')
    expect(stepBefore('reschedule', 'time', false)).toBe('staff')
  })
})

describe('stepCounter', () => {
  it('counts the shown step among the mode\'s steps', () => {
    expect(stepCounter('book', 'time', false)).toEqual({ n: 4, of: 4 }) // today's counter
    expect(stepCounter('book', 'time', true)).toEqual({ n: 5, of: 5 })
    expect(stepCounter('couples', 'time', false)).toEqual({ n: 4, of: 4 })
    expect(stepCounter('couples', 'staff', false)).toEqual({ n: 4, of: 4 })
    expect(stepCounter('reschedule', 'staff', false)).toEqual({ n: 3, of: 4 }) // today's counter
    expect(stepCounter('promotion', 'treatment', false)).toEqual({ n: 1, of: 4 })
  })
})
