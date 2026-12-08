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
  certificate: { src: '/gift/certificado.png', width: 1920, height: 1080 },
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

// Where each ruled line of the certificate image sits, as a fraction of its
// height. A field's box ends on its line, and pictureFields pushes the text to
// the bottom of the box, so one line or two, large or shrunk, it rests just
// above the rule.
const LINE = { para: 0.331, de: 0.405, tratamientos: 0.512, mensaje: 0.619, pie: 0.694 } as const

function certificateFields(s: PictureSource): PictureField[] {
  return [
    { key: 'para', x: 0.25, y: LINE.para - boxHeight(1, 0.045), w: 0.583, h: boxHeight(1, 0.045), maxSize: 0.045, minSize: 0.028, maxLines: 1, align: 'left', text: s.recipientName },
    { key: 'de', x: 0.25, y: LINE.de - boxHeight(1, 0.045), w: 0.583, h: boxHeight(1, 0.045), maxSize: 0.045, minSize: 0.028, maxLines: 1, align: 'left', text: s.senderName },
    {
      key: 'tratamientos',
      x: 0.3,
      y: LINE.tratamientos - boxHeight(2),
      w: 0.533,
      h: boxHeight(2),
      maxSize: SIZE,
      minSize: 0.026,
      maxLines: 2,
      align: 'left',
      text: s.treatmentNames && s.treatmentNames.length > 0 ? formatTreatmentNames(s.treatmentNames) : '',
    },
    { key: 'mensaje', x: 0.26, y: LINE.mensaje - boxHeight(2), w: 0.573, h: boxHeight(2), maxSize: SIZE, minSize: 0.026, maxLines: 2, italic: true, align: 'left', text: s.message ?? '' },
    { key: 'codigo', x: 0.25, y: LINE.pie - boxHeight(1), w: 0.26, h: boxHeight(1), maxSize: SIZE, minSize: 0.026, maxLines: 1, dim: s.code === null, align: 'left', text: s.code ?? UNPAID_CODE },
    { key: 'valido', x: 0.64, y: LINE.pie - boxHeight(1), w: 0.193, h: boxHeight(1), maxSize: SIZE, minSize: 0.026, maxLines: 1, align: 'left', text: validityText(s.validUntil) },
  ]
}

function giftcardFields(s: PictureSource): PictureField[] {
  if (s.printAmount === false) return []
  return [
    { key: 'monto', x: 0.2, y: 0.8, w: 0.6, h: boxHeight(1, 0.07), maxSize: 0.07, minSize: 0.04, maxLines: 1, align: 'center', text: money(s.amountCents) },
  ]
}

export function pictureFields(kind: PictureKind, s: PictureSource): FittedField[] {
  const aspect = PICTURE[kind].width / PICTURE[kind].height
  const fields = kind === 'certificate' ? certificateFields(s) : giftcardFields(s)
  return fields.map((f) => {
    const fitted = fitText(f.text, f, aspect)
    // Bottom-aligned: the box shrinks to the text it holds and keeps its lower edge.
    const used = Math.min(f.h, fitted.lines.length * fitted.size * LINE_HEIGHT)
    return { ...f, ...fitted, y: f.y + f.h - used, h: used }
  })
}

/** The gift card's note under the image: values only, the component adds the labels. */
export function pictureNote(s: PictureSource): {
  para: string
  de: string
  mensaje: string | null
  codigo: string
  valido: string | null
} {
  const valido = validityText(s.validUntil)
  return {
    para: s.recipientName,
    de: s.senderName,
    mensaje: s.message && s.message.trim() ? s.message : null,
    codigo: s.code ?? UNPAID_CODE,
    valido: valido || null,
  }
}
