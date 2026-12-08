import { cardFace } from '@/lib/giftshop/cardFace'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'
import { validityMonthLabel } from '@/lib/giftshop/validity'

// Where each text goes on the gift picture and how long text is fitted. The
// browser overlay and the server PNG route both read this one file, so the two
// can never place a word differently. Pure: no React, no Next.

export type PictureKind = 'certificate' | 'giftcard'

export interface PictureSource {
  recipientName: string
  senderName: string
  treatmentNames: string[] | null
  amountCents: number
  printAmount: boolean | null
  message: string | null
  /** null means the order is not paid yet */
  code: string | null
  /** ISO date, or null */
  validUntil: string | null
}

export interface PictureField {
  key: 'para' | 'de' | 'tratamientos' | 'mensaje' | 'codigo' | 'valido' | 'monto'
  /** x, y, w, h are fractions (0..1) of the image; sizes are fractions of its height */
  x: number
  y: number
  w: number
  h: number
  maxSize: number
  minSize: number
  maxLines: 1 | 2
  italic?: boolean
  dim?: boolean
  align: 'left' | 'center'
  text: string
}

export interface FittedField extends PictureField {
  size: number
  lines: string[]
}

export const PICTURE = {
  certificate: { src: '/gift/certificado-base.png', width: 1920, height: 1080 },
  giftcard: { src: '/gift/gift-card.jpg', width: 1600, height: 1035 },
} as const

const UNPAID_CODE = 'Se asigna al pagar'

// A line is about 1.15 times the text size tall.
const LINE_HEIGHT = 1.15

export function pictureKind(card: {
  gift_treatment_names?: string[] | null
  print_amount?: boolean | null
}): PictureKind {
  // Any card that names treatments is a certificate, whether or not it prints
  // an amount (the approved spec); only a monetary card is a gift card.
  return cardFace(card).treatments !== null ? 'certificate' : 'giftcard'
}

// Average character width as a fraction of the text size. One factor for all
// text: the estimate only has to be safe, not exact.
const CHAR_WIDTH = 0.46

/** Greedy wrap on spaces; a word longer than a line is split. Counts code points. */
function wrap(text: string, maxChars: number): string[] {
  const lines: string[] = []
  let line: string[] = []
  const flush = () => {
    if (line.length) lines.push(line.join(''))
    line = []
  }
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = Array.from(word)
    while (rest.length > maxChars) {
      flush()
      lines.push(rest.slice(0, maxChars).join(''))
      rest = rest.slice(maxChars)
    }
    if (!line.length) line = rest
    else if (line.length + 1 + rest.length <= maxChars) line = [...line, ' ', ...rest]
    else {
      flush()
      line = rest
    }
  }
  flush()
  return lines
}

/**
 * Fits text into a box. `aspect` is the image's width / height: sizes are
 * fractions of the height and box widths fractions of the width, so a
 * character is CHAR_WIDTH * size / aspect wide as a fraction of the width.
 * Steps the size down by 8% until it fits, then cuts the last line with "…".
 */
export function fitText(
  text: string,
  box: { w: number; maxSize: number; minSize: number; maxLines: 1 | 2 },
  aspect: number,
): { size: number; lines: string[] } {
  const clean = text.trim()
  if (!clean) return { size: box.maxSize, lines: [] }
  const charsAt = (size: number) => Math.max(1, Math.floor(box.w / ((CHAR_WIDTH * size) / aspect)))

  let size = box.maxSize
  for (;;) {
    const lines = wrap(clean, charsAt(size))
    if (lines.length <= box.maxLines) return { size, lines }
    const next = size * 0.92
    if (next < box.minSize) break
    size = next
  }

  // The 8% steps can jump past minSize, so try minSize itself before cutting.
  size = box.minSize
  const maxChars = charsAt(size)
  const lines = wrap(clean, maxChars)
  if (lines.length <= box.maxLines) return { size, lines }
  const kept = lines.slice(0, box.maxLines - 1)
  const last = Array.from(lines.slice(box.maxLines - 1).join(' '))
  kept.push(`${last.slice(0, maxChars - 1).join('').trimEnd()}…`)
  return { size, lines: kept }
}

function money(cents: number): string {
  const v = cents / 100
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`
}

function validityText(validUntil: string | null): string {
  const label = validUntil ? validityMonthLabel(validUntil) : ''
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : ''
}

// Starting positions from the approved mock-up; they are tuned by eye against
// the images. Each box is tall enough for maxLines lines at maxSize.
const SIZE = 0.04
const boxHeight = (lines: number, size = SIZE) => lines * size * LINE_HEIGHT

export interface PictureLabel {
  text: string
  /** x and y (the top of the label) are fractions of the image; size is a fraction of its height */
  x: number
  y: number
  size: number
}

export interface PictureRule {
  /** a thin horizontal line: x, y and w are fractions of the image */
  x: number
  y: number
  w: number
}

// The certificate's background carries no rows: each row (its label, its rule
// and its text) is drawn only when it has something to say, so a certificate
// with no "De" or no message has no empty line. The rows that stay close up and
// sit centred in the space the full set takes. Measures come from the design
// (960 x 540): rows 40 and 58 px tall, labels 10 px, 8 px above the rule.
const ROWS_TOP = 0.257
const ROW = 0.074
const ROW_TALL = 0.107
const ROW_LAST = 0.075
const ROWS_FULL = ROW * 2 + ROW_TALL * 2 + ROW_LAST
const LEFT = 1 / 6
const RIGHT = 5 / 6
const GAP = 36 / 960
const HALF = (RIGHT - LEFT - GAP) / 2
const LABEL_SIZE = 10 / 540
export const LABEL_LINE_HEIGHT = 1.2
const LABEL_LIFT = 8 / 540
/** The rule is 1 px of the 540 px design. */
export const RULE_THICKNESS = 1 / 540

type Cell = { label: string; x: number; w: number; field: Omit<PictureField, 'y'> }

function certificateLayout(s: PictureSource): { fields: PictureField[]; labels: PictureLabel[]; rules: PictureRule[] } {
  const one = (size: number) => ({ h: boxHeight(1, size), maxSize: size, minSize: size === SIZE ? 0.026 : 0.028, maxLines: 1 as const, align: 'left' as const })
  const two = { h: boxHeight(2), maxSize: SIZE, minSize: 0.026, maxLines: 2 as const, align: 'left' as const }
  const sender = s.senderName.trim()
  const message = (s.message ?? '').trim()
  const full = { x: LEFT, w: RIGHT - LEFT }

  const rows: { h: number; cells: Cell[] }[] = [
    { h: ROW, cells: [{ label: 'Para', ...full, field: { key: 'para', x: 0.25, w: 0.583, ...one(0.045), text: s.recipientName } }] },
  ]
  if (sender) rows.push({ h: ROW, cells: [{ label: 'De', ...full, field: { key: 'de', x: 0.25, w: 0.583, ...one(0.045), text: sender } }] })
  rows.push({
    h: ROW_TALL,
    cells: [
      {
        label: 'Tratamientos',
        ...full,
        field: { key: 'tratamientos', x: 0.3, w: 0.533, ...two, text: s.treatmentNames && s.treatmentNames.length > 0 ? formatTreatmentNames(s.treatmentNames) : '' },
      },
    ],
  })
  if (message) rows.push({ h: ROW_TALL, cells: [{ label: 'Mensaje', ...full, field: { key: 'mensaje', x: 0.26, w: 0.573, ...two, italic: true, text: message } }] })
  rows.push({
    h: ROW_LAST,
    cells: [
      { label: 'Código', x: LEFT, w: HALF, field: { key: 'codigo', x: 0.25, w: 0.23, ...one(SIZE), dim: s.code === null, text: s.code ?? UNPAID_CODE } },
      { label: 'Válido hasta', x: RIGHT - HALF, w: HALF, field: { key: 'valido', x: 0.64, w: 0.193, ...one(SIZE), text: validityText(s.validUntil) } },
    ],
  })

  const fields: PictureField[] = []
  const labels: PictureLabel[] = []
  const rules: PictureRule[] = []
  let y = ROWS_TOP + (ROWS_FULL - rows.reduce((sum, r) => sum + r.h, 0)) / 2
  for (const row of rows) {
    y += row.h
    for (const c of row.cells) {
      rules.push({ x: c.x, y, w: c.w })
      labels.push({ text: c.label, x: c.x, y: y - LABEL_LIFT - LABEL_SIZE * LABEL_LINE_HEIGHT, size: LABEL_SIZE })
      fields.push({ ...c.field, y: y - c.field.h })
    }
  }
  return { fields, labels, rules }
}

function giftcardFields(s: PictureSource): PictureField[] {
  if (s.printAmount === false) return []
  return [
    { key: 'monto', x: 0.2, y: 0.8, w: 0.6, h: boxHeight(1, 0.07), maxSize: 0.07, minSize: 0.04, maxLines: 1, align: 'center', text: money(s.amountCents) },
  ]
}

/** Everything drawn over the picture: the fitted texts, and for a certificate its labels and rules. */
export function pictureLayout(
  kind: PictureKind,
  s: PictureSource,
): { fields: FittedField[]; labels: PictureLabel[]; rules: PictureRule[] } {
  const aspect = PICTURE[kind].width / PICTURE[kind].height
  const raw = kind === 'certificate' ? certificateLayout(s) : { fields: giftcardFields(s), labels: [], rules: [] }
  const fields = raw.fields.map((f) => {
    const fitted = fitText(f.text, f, aspect)
    // Bottom-aligned: the box shrinks to the text it holds and keeps its lower edge.
    const used = Math.min(f.h, fitted.lines.length * fitted.size * LINE_HEIGHT)
    return { ...f, ...fitted, y: f.y + f.h - used, h: used }
  })
  return { fields, labels: raw.labels, rules: raw.rules }
}

export function pictureFields(kind: PictureKind, s: PictureSource): FittedField[] {
  return pictureLayout(kind, s).fields
}

/** The gift card's note under the image: values only, the component adds the labels. */
export function pictureNote(s: PictureSource): {
  para: string
  /** null when no sender was typed: the note then has no De row */
  de: string | null
  mensaje: string | null
  codigo: string
  valido: string | null
} {
  const valido = validityText(s.validUntil)
  return {
    para: s.recipientName,
    de: s.senderName.trim() || null,
    mensaje: s.message && s.message.trim() ? s.message : null,
    codigo: s.code ?? UNPAID_CODE,
    valido: valido || null,
  }
}
