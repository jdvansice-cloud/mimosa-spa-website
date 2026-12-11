import { fold } from './addonMatch'

/**
 * The category of the treatment list that a shortcut key opens ("facial" opens
 * "Faciales"): the first, in list order, whose name starts with the key, ignoring
 * case and accents. Null when none does, so the list opens as it always does.
 */
export function matchCategory(categories: readonly string[], key: string): string | null {
  const k = fold(key.trim())
  if (!k) return null
  return categories.find((c) => fold(c).startsWith(k)) ?? null
}
