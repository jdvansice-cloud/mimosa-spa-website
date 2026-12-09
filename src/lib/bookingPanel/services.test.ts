import { describe, expect, it } from 'vitest'
import { plainText, toPanelTreatment, toServiceRows } from './services'

describe('toServiceRows', () => {
  it('maps the services answer to panel rows, dollars to whole cents', () => {
    const rows = toServiceRows(
      [
        {
          Id: 49,
          Name: 'Mimosa Relax - 60 min',
          Duration: 60,
          Price: 79,
          Category: 'Masajes',
          Description: '<p>Masaje relajante.</p>',
          IsAddOn: false,
        },
        { Id: 51, Name: 'Facial', Duration: 50, Price: 64.49, Category: 'Faciales', Description: null },
      ],
      false,
    )
    expect(rows).toEqual([
      {
        id: 49,
        name: 'Mimosa Relax - 60 min',
        durationMinutes: 60,
        priceCents: 7900,
        isAddon: false,
        category: 'Masajes',
        description: '<p>Masaje relajante.</p>',
      },
      {
        id: 51,
        name: 'Facial',
        durationMinutes: 50,
        priceCents: 6449,
        isAddon: false,
        category: 'Faciales',
        description: '',
      },
    ])
  })

  it('marks every row of the add-ons answer as an add-on (the route sends IsAddOn false)', () => {
    const rows = toServiceRows([{ Id: 10, Name: 'Exfoliación', Duration: 20, Price: 29, IsAddOn: false }], true)
    expect(rows[0]).toMatchObject({ id: 10, isAddon: true, priceCents: 2900, category: '' })
  })

  it('skips malformed items and answers [] for anything but an array', () => {
    expect(toServiceRows(null, false)).toEqual([])
    expect(toServiceRows({ services: [] }, false)).toEqual([])
    const rows = toServiceRows(
      [{ Name: 'no id' }, { Id: 3 }, null, { Id: 4, Name: 'Ok', Price: 'x', Duration: -5 }],
      false,
    )
    expect(rows).toEqual([
      { id: 4, name: 'Ok', durationMinutes: 0, priceCents: 0, isAddon: false, category: '', description: '' },
    ])
  })
})

describe('toPanelTreatment', () => {
  it('keeps only the panel fields', () => {
    const [row] = toServiceRows([{ Id: 49, Name: 'Relax', Duration: 60, Price: 79, Category: 'Masajes' }], false)
    expect(toPanelTreatment(row)).toEqual({
      id: 49,
      name: 'Relax',
      durationMinutes: 60,
      priceCents: 7900,
      isAddon: false,
    })
  })
})

describe('plainText', () => {
  it('drops tags, decodes entities and collapses spaces', () => {
    expect(plainText('<p>Masaje&nbsp;relajante<br/>de cuerpo&nbsp;completo.</p><p>Aceite &amp; calor.</p>')).toBe(
      'Masaje relajante de cuerpo completo. Aceite & calor.',
    )
  })

  it('decodes accented and numeric entities', () => {
    expect(plainText('Relajaci&oacute;n &#243; &#xF1; &Aacute;rea &iquest;s&iacute;?')).toBe('Relajación ó ñ Área ¿sí?')
  })

  it('answers an empty string for nothing', () => {
    expect(plainText(null)).toBe('')
    expect(plainText(undefined)).toBe('')
    expect(plainText('  <br>  ')).toBe('')
  })

  it('leaves unknown entities as they are', () => {
    expect(plainText('a &bogus; b')).toBe('a &bogus; b')
  })
})
