import type { PanelMode, PanelStep } from './store'

/** The step the header shows: couples mode has three (1, 2, then 4 shown as 3); every other mode shows the step of four. */
export function panelStepNumber(mode: PanelMode, step: PanelStep): { n: number; of: number } {
  if (mode === 'couples') return { n: step === 4 ? 3 : step, of: 3 }
  return { n: step, of: 4 }
}
