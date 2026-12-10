import type { PanelTreatment } from './types'

/**
 * The treatment's name without its length ("Mimosa Relax - 60 min" -> "mimosa relax"),
 * lower-cased and without accents, so the 60 and 90 minute versions share one stem.
 */
export function lengthStem(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s*(\(|-)?\s*\d+\s*min\)?\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The same treatment in every length offered (add-ons never), shortest first. */
export function lengthOptions(t: PanelTreatment, all: PanelTreatment[]): PanelTreatment[] {
  const stem = lengthStem(t.name)
  return all
    .filter((x) => !x.isAddon && lengthStem(x.name) === stem)
    .sort((a, b) => a.durationMinutes - b.durationMinutes)
}
