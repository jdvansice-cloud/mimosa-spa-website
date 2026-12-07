// Which printer a gift-card label goes to.
//
// Split out of qzPrint.ts so the rules can be unit tested without a browser:
// nothing here draws or prints.
//
// A label only ever goes to a printer that is a label printer by name (D520,
// TSP143) or that staff picked by hand from the list. It never falls back to
// the computer's default printer: on a computer with no label printer (the
// second computer of printHost.ts, before it is pointed at the one that has
// it) that default is an office printer, which printed the label on paper
// and was then remembered as "the label printer".

import {
  LabelPrinterProfile,
  PRINTER_PROFILES,
  D520_PROFILE,
} from '@/components/admin/giftcards/labels/types'
import { Qz, QzError } from '@/lib/qz/client'
import { getPrintHost } from '@/lib/qz/printHost'

// v2: bumped when the D520 replaced the Star as primary so a stale saved
// Star choice doesn't shadow the new resolution order.
// v3: bumped when the default-printer fallback was removed, so an office
// printer remembered through it is forgotten.
const PRINTER_STORAGE_KEY = 'giftcard-qz-printer-v3'

/**
 * A printer name belongs to the computer whose QZ Tray listed it, so the
 * choice is kept per print host ('' = this computer).
 */
function storageKey(): string {
  const host = getPrintHost()
  return host ? `${PRINTER_STORAGE_KEY}@${host}` : PRINTER_STORAGE_KEY
}

export function getSavedPrinter(): string | null {
  try {
    return localStorage.getItem(storageKey())
  } catch {
    return null
  }
}

export function savePrinter(name: string): void {
  try {
    localStorage.setItem(storageKey(), name)
  } catch {
    // localStorage unavailable — the printer just won't be remembered
  }
}

/** Geometry profile for a printer name (D520 assumed for unknown names). */
function profileFor(name: string): LabelPrinterProfile {
  return (
    PRINTER_PROFILES.find((p) => name.toUpperCase().includes(p.hint.toUpperCase())) ??
    D520_PROFILE
  )
}

/** Saved choice first, then a label printer by name, else the picker. */
export async function resolvePrinter(qz: Qz): Promise<{ name: string; profile: LabelPrinterProfile }> {
  const saved = getSavedPrinter()
  if (saved) {
    try {
      const name = (await qz.printers.find(saved)) as string
      return { name, profile: profileFor(name) }
    } catch {
      // saved printer gone — fall through to search
    }
  }
  for (const profile of PRINTER_PROFILES) {
    try {
      const name = (await qz.printers.find(profile.hint)) as string
      return { name, profile }
    } catch {
      // not connected — try the next known printer
    }
  }
  let all: string[] = []
  try {
    const found = await qz.printers.find()
    all = Array.isArray(found) ? found : [found]
  } catch {
    // even enumeration failed — report with an empty list
  }
  const host = getPrintHost()
  const where = host
    ? `en ${host}. Revisa que esté instalada en esa computadora.`
    : 'en esta computadora. Si está conectada a otra computadora, indícalo abajo en «Impresora: Cambiar».'
  const pick = all.length ? ' Si es una de estas, selecciónala.' : ''
  throw new QzError('printer', `No se encontró la impresora de etiquetas (D520 / TSP143) ${where}${pick}`, all)
}
