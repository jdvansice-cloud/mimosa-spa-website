import type { PanelMode } from './store'

export type PanelStep = 'treatment' | 'addons' | 'spa' | 'staff' | 'time'

/** Every step in the order the panel can show them. */
const ORDER: readonly PanelStep[] = ['treatment', 'addons', 'spa', 'staff', 'time']

/**
 * The steps a mode shows, in order. book / promotion / reschedule: treatment,
 * [addons when addonsStep], spa, staff, time. couples: treatment, addons, spa,
 * time (no therapist choice; the add-on step is always there).
 */
export function panelSteps(mode: PanelMode, addonsStep: boolean): PanelStep[] {
  if (mode === 'couples') return ['treatment', 'addons', 'spa', 'time']
  return ORDER.filter((s) => s !== 'addons' || addonsStep)
}

/**
 * The step to draw: `step` itself when the mode has it, else the next one it
 * has, in the order above (couples 'staff' → 'time'; 'addons' with the switch
 * off → 'spa'). Reschedule never shows before 'staff'.
 */
export function shownStep(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep {
  const steps = panelSteps(mode, addonsStep)
  const from = mode === 'reschedule' && ORDER.indexOf(step) < ORDER.indexOf('staff') ? 'staff' : step
  const at = ORDER.indexOf(from)
  return steps.find((s) => ORDER.indexOf(s) >= at) ?? steps[steps.length - 1]
}

/** The step after the one shown; the last stays. */
export function stepAfter(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep {
  const steps = panelSteps(mode, addonsStep)
  const shown = shownStep(mode, step, addonsStep)
  return steps[Math.min(steps.length - 1, steps.indexOf(shown) + 1)]
}

/** The step before the one shown; the first stays (reschedule: 'staff'). */
export function stepBefore(mode: PanelMode, step: PanelStep, addonsStep: boolean): PanelStep {
  const steps = panelSteps(mode, addonsStep)
  const shown = shownStep(mode, step, addonsStep)
  return shownStep(mode, steps[Math.max(0, steps.indexOf(shown) - 1)], addonsStep)
}

/** "Paso n de of": the shown step's place in panelSteps. */
export function stepCounter(mode: PanelMode, step: PanelStep, addonsStep: boolean): { n: number; of: number } {
  const steps = panelSteps(mode, addonsStep)
  return { n: steps.indexOf(shownStep(mode, step, addonsStep)) + 1, of: steps.length }
}
