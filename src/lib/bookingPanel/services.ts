import type { PanelTreatment } from './types'

/** A treatment or add-on from `GET /api/mindbody/services`, as the panel shows it. */
export interface ServiceRow extends PanelTreatment {
  /** The route's Spanish category ("Masajes"); '' when missing. */
  category: string
  /** Mindbody's online description, HTML; '' when missing. */
  description: string
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The services route's `services` list as panel rows. The route already takes the
 * 7% ITBMS out and sends `Price` in dollars, so cents are `Math.round(Price * 100)`.
 * The route marks every row `IsAddOn: false`, so the caller says which list it asked for.
 */
export function toServiceRows(services: unknown, isAddon: boolean): ServiceRow[] {
  if (!Array.isArray(services)) return []
  const rows: ServiceRow[] = []
  for (const s of services) {
    if (!s || typeof s !== 'object') continue
    const o = s as Record<string, unknown>
    const id = num(o.Id)
    if (id === null || typeof o.Name !== 'string') continue
    const price = num(o.Price)
    const duration = num(o.Duration)
    rows.push({
      id,
      name: o.Name,
      durationMinutes: duration !== null && duration > 0 ? duration : 0,
      priceCents: price !== null && price > 0 ? Math.round(price * 100) : 0,
      isAddon,
      category: typeof o.Category === 'string' ? o.Category : '',
      description: typeof o.Description === 'string' ? o.Description : '',
    })
  }
  return rows
}

/** Only the panel's own fields, so the store and the bag never carry the extras. */
export function toPanelTreatment(t: PanelTreatment): PanelTreatment {
  return {
    id: t.id,
    name: t.name,
    durationMinutes: t.durationMinutes,
    priceCents: t.priceCents,
    isAddon: t.isAddon,
  }
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  iquest: '¿', iexcl: '¡', ordm: 'º', ordf: 'ª', middot: '·', ndash: '–', mdash: '—',
  hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
}

/** Mindbody's HTML description as one line of plain text (React escapes it on render). */
export function plainText(html: string | null | undefined): string {
  if (!html) return ''
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
      }
      return ENTITIES[code] ?? whole
    })
    .replace(/\s+/g, ' ')
    .trim()
}
