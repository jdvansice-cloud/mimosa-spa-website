import { describe, expect, it } from 'vitest'
import { PICTURE, fitText, pictureFields, pictureLayout, pictureKind, pictureNote, type PictureSource } from './giftPicture'

const base: PictureSource = {
  recipientName: 'Ana Pérez',
  senderName: 'Juan',
  treatmentNames: ['Masaje relajante 60 min'],
  amountCents: 10000,
  printAmount: false,
  message: 'Feliz cumpleaños',
  code: 'MO000023',
  validUntil: '2027-12-06T12:00:00Z',
}

const aspectOf = (kind: 'certificate' | 'giftcard') => PICTURE[kind].width / PICTURE[kind].height
const estWidth = (text: string, size: number, aspect: number) => (text.length * 0.46 * size) / aspect

describe('pictureKind', () => {
  it('is a certificate for treatments without a printed amount', () => {
    expect(pictureKind({ gift_treatment_names: ['Masaje'], print_amount: false })).toBe('certificate')
  })
  it('is a certificate for an experience too (treatments and a printed amount)', () => {
    expect(pictureKind({ gift_treatment_names: ['Masaje'], print_amount: true })).toBe('certificate')
  })
  it('is a gift card for a monetary card', () => {
    expect(pictureKind({ gift_treatment_names: null, print_amount: null })).toBe('giftcard')
    expect(pictureKind({})).toBe('giftcard')
  })
})

describe('pictureFields', () => {
  const keys = (fs: { key: string }[]) => fs.map((f) => f.key)

  it('gives a certificate its six fields in order and never an amount', () => {
    expect(keys(pictureFields('certificate', base))).toEqual(['para', 'de', 'tratamientos', 'mensaje', 'codigo', 'valido'])
    expect(keys(pictureFields('certificate', { ...base, printAmount: true }))).not.toContain('monto')
  })

  it('gives a gift card only the amount, and nothing when it is not printed', () => {
    expect(keys(pictureFields('giftcard', { ...base, printAmount: true }))).toEqual(['monto'])
    expect(keys(pictureFields('giftcard', { ...base, printAmount: null }))).toEqual(['monto'])
    expect(pictureFields('giftcard', { ...base, printAmount: false })).toEqual([])
  })

  it('formats the amount without cents when whole', () => {
    const at = (amountCents: number) =>
      pictureFields('giftcard', { ...base, printAmount: true, amountCents })[0].text
    expect(at(10000)).toBe('$100')
    expect(at(8453)).toBe('$84.53')
  })

  it('shows the code, or a dimmed placeholder while unpaid', () => {
    const paid = pictureFields('certificate', base).find((f) => f.key === 'codigo')!
    expect(paid.text).toBe('MO000023')
    expect(paid.dim).toBeFalsy()
    const unpaid = pictureFields('certificate', { ...base, code: null }).find((f) => f.key === 'codigo')!
    expect(unpaid.text).toBe('Se asigna al pagar')
    expect(unpaid.dim).toBe(true)
  })

  it('capitalises the validity month and leaves it empty without a date', () => {
    const f = (validUntil: string | null) =>
      pictureFields('certificate', { ...base, validUntil }).find((x) => x.key === 'valido')!
    expect(f('2027-12-06T12:00:00Z').text).toBe('Diciembre de 2027')
    expect(f(null).text).toBe('')
  })

  it('writes the treatments with the shared formatter', () => {
    const t = pictureFields('certificate', base).find((f) => f.key === 'tratamientos')!
    expect(t.text).toContain('Masaje relajante 60 min')
  })

  it('keeps every box inside the image', () => {
    for (const f of [...pictureFields('certificate', base), ...pictureFields('giftcard', { ...base, printAmount: true })]) {
      expect(f.x + f.w).toBeLessThanOrEqual(1)
      expect(f.y + f.h).toBeLessThanOrEqual(1)
    }
  })

  it('keeps certificate boxes from overlapping', () => {
    const fs = pictureFields('certificate', base)
    for (let i = 0; i < fs.length; i++) {
      for (let j = i + 1; j < fs.length; j++) {
        const a = fs[i]
        const b = fs[j]
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
        expect(apart, `${a.key} vs ${b.key}`).toBe(true)
      }
    }
  })

  it('cuts a 400-character sender name to one line with an ellipsis', () => {
    const long = Array.from({ length: 50 }, () => 'Nombre').join(' ').slice(0, 400)
    const de = pictureFields('certificate', { ...base, senderName: long }).find((f) => f.key === 'de')!
    expect(de.lines.length).toBe(1)
    expect(de.lines[0].endsWith('…')).toBe(true)
    expect(de.size).toBeCloseTo(de.minSize, 6)
    expect(estWidth(de.lines[0], de.size, aspectOf('certificate'))).toBeLessThanOrEqual(de.w + 1e-9)
  })

  it('keeps a 300-character message to two lines', () => {
    const msg = Array.from({ length: 60 }, () => 'hola').join(' ').slice(0, 300)
    const m = pictureFields('certificate', { ...base, message: msg }).find((f) => f.key === 'mensaje')!
    expect(m.lines.length).toBeLessThanOrEqual(2)
  })
})

describe('fitText', () => {
  const box = { w: 0.5, maxSize: 0.05, minSize: 0.03, maxLines: 2 as const }

  it('keeps short text at full size on one line', () => {
    expect(fitText('Hola', box, 1.78)).toEqual({ size: 0.05, lines: ['Hola'] })
  })

  it('wraps on spaces before shrinking past the line limit', () => {
    const r = fitText('uno dos tres cuatro cinco seis siete ocho nueve diez once doce', box, 1.78)
    expect(r.lines.length).toBeLessThanOrEqual(2)
    for (const l of r.lines) expect(estWidth(l, r.size, 1.78)).toBeLessThanOrEqual(0.5 + 1e-9)
  })

  it('splits a single overlong word instead of overflowing', () => {
    const r = fitText('x'.repeat(500), { ...box, maxLines: 1 }, 1.78)
    expect(r.lines.length).toBe(1)
    expect(r.lines[0].endsWith('…')).toBe(true)
  })

  it('returns text whole when it only fits at minSize', () => {
    const text = `${'a'.repeat(64)} ${'b'.repeat(63)}`
    const r = fitText(text, { w: 0.5, maxSize: 0.05, minSize: 0.03, maxLines: 2 }, 1.78)
    expect(r.size).toBeCloseTo(0.03, 9)
    expect(r.lines).toEqual(['a'.repeat(64), 'b'.repeat(63)])
    expect(r.lines.join('')).not.toContain('…')
  })

  it('does not split a surrogate pair when it cuts', () => {
    const text = `${'a'.repeat(62)}😀${'b'.repeat(200)}`
    const r = fitText(text, { w: 0.5, maxSize: 0.05, minSize: 0.03, maxLines: 1 }, 1.78)
    expect(r.lines[0].endsWith('…')).toBe(true)
    expect(r.lines[0]).toContain('😀')
    expect(r.lines[0]).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  it('returns no lines for empty text', () => {
    expect(fitText('   ', box, 1.78).lines).toEqual([])
  })
})

describe('pictureNote', () => {
  it('gives the values only and drops a missing message or date', () => {
    const n = pictureNote({ ...base, message: null, validUntil: null, code: null })
    expect(n.para).toBe('Ana Pérez')
    expect(n.de).toBe('Juan')
    expect(n.mensaje).toBeNull()
    expect(n.codigo).toBe('Se asigna al pagar')
    expect(n.valido).toBeNull()
  })
  it('has no De without a sender', () => {
    expect(pictureNote({ ...base, senderName: '' }).de).toBeNull()
    expect(pictureNote({ ...base, senderName: '   ' }).de).toBeNull()
  })
  it('includes the message and validity when present', () => {
    const n = pictureNote(base)
    expect(n.mensaje).toBe('Feliz cumpleaños')
    expect(n.valido).toBe('Diciembre de 2027')
  })
})

describe('certificate text rests on its ruled line', () => {
  const bottom = (s: PictureSource, key: string) => {
    const f = pictureFields('certificate', s).find((x) => x.key === key)!
    return { end: f.y + f.h, tall: f.h, lines: f.lines.length, size: f.size }
  }
  const long = 'Masaje relajante 90 min, Masaje de piedras calientes 60 min, Facial hidratante profundo'

  it('one line or two, a field ends at the same place', () => {
    const one = bottom(base, 'mensaje')
    const two = bottom({ ...base, message: `${long} ${long}` }, 'mensaje')
    expect(one.lines).toBe(1)
    expect(two.lines).toBe(2)
    expect(one.end).toBeCloseTo(two.end, 6)
    expect(one.end).toBeCloseTo(0.619, 6)
  })

  it('a shrunk name ends where a short one does, and the box is only as tall as its text', () => {
    const short = bottom(base, 'para')
    const shrunk = bottom({ ...base, recipientName: 'María Fernanda de los Ángeles Rodríguez Quintero de Vallarino' }, 'para')
    expect(shrunk.size).toBeLessThan(short.size)
    expect(shrunk.end).toBeCloseTo(short.end, 6)
    expect(shrunk.tall).toBeCloseTo(shrunk.size * 1.15, 6)
  })
})

describe('a certificate only has the rows that are filled', () => {
  const labels = (s: PictureSource) => pictureLayout('certificate', s).labels.map((l) => l.text)
  const keys = (s: PictureSource) => pictureLayout('certificate', s).fields.map((f) => f.key)
  const ys = (s: PictureSource) => pictureLayout('certificate', s).rules.map((r) => r.y)

  it('with everything filled: six labels, six rules, the last on the old bottom line', () => {
    expect(labels(base)).toEqual(['Para', 'De', 'Tratamientos', 'Mensaje', 'Código', 'Válido hasta'])
    expect(pictureLayout('certificate', base).rules).toHaveLength(6)
    expect(Math.max(...ys(base))).toBeCloseTo(0.694, 6)
    expect(Math.min(...ys(base))).toBeCloseTo(0.331, 6)
  })

  it('no sender: no De label, text or rule', () => {
    const s = { ...base, senderName: '  ' }
    expect(labels(s)).toEqual(['Para', 'Tratamientos', 'Mensaje', 'Código', 'Válido hasta'])
    expect(keys(s)).not.toContain('de')
    expect(pictureLayout('certificate', s).rules).toHaveLength(5)
  })

  it('no message: no Mensaje label, text or rule', () => {
    for (const message of [null, '', '   ']) {
      const s = { ...base, message }
      expect(labels(s)).toEqual(['Para', 'De', 'Tratamientos', 'Código', 'Válido hasta'])
      expect(keys(s)).not.toContain('mensaje')
    }
  })

  it('the rows that stay close up and sit centred where the full set sat', () => {
    const s = { ...base, senderName: '', message: null }
    const top = Math.min(...ys(s)) - 0.074 // the first row is 0.074 tall
    const bottom = Math.max(...ys(s))
    expect(top - 0.257).toBeCloseTo(0.694 - bottom, 6)
    expect(bottom - top).toBeCloseTo(0.074 + 0.107 + 0.075, 6)
  })

  it('each text still ends on its own rule', () => {
    const l = pictureLayout('certificate', { ...base, senderName: '' })
    for (const f of l.fields) {
      expect(l.rules.some((r) => Math.abs(r.y - (f.y + f.h)) < 1e-6 && r.x <= f.x && f.x + f.w <= r.x + r.w + 1e-6)).toBe(true)
    }
  })

  it('a gift card has no labels and no rules', () => {
    const l = pictureLayout('giftcard', { ...base, treatmentNames: null, printAmount: true })
    expect(l.labels).toEqual([])
    expect(l.rules).toEqual([])
    expect(l.fields.map((f) => f.key)).toEqual(['monto'])
  })
})
