import { describe, it, expect } from 'vitest'
import es from '@/messages/es.json'
import en from '@/messages/en.json'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree | undefined, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(tree ?? {})) {
    if (typeof value === 'string') out[prefix + key] = value
    else Object.assign(out, flatten(value, `${prefix}${key}.`))
  }
  return out
}

const KEYS = [
  'season.dic8', 'season.navidad', 'season.feb14',
  'title', 'subtitleTreatments', 'subtitleAmount', 'cta', 'bookCta',
  'step1Treatments', 'step1Amount', 'step2', 'step3',
].sort()

const esCopy = flatten((es as unknown as { home: { giftHero?: Tree } }).home.giftHero)
const enCopy = flatten((en as unknown as { home: { giftHero?: Tree } }).home.giftHero)

describe('the gift hero wording', () => {
  it('has every text in Spanish and in English, and nothing else', () => {
    expect(Object.keys(esCopy).sort()).toEqual(KEYS)
    expect(Object.keys(enCopy).sort()).toEqual(KEYS)
  })
  // The owner had the example card ("Un regalo para Mamá… Con cariño, Sofía")
  // taken out on 4 Dec 2026: his banner photo shows the real gift bag and card.
  it('has no example gift card', () => {
    for (const key of [...Object.keys(esCopy), ...Object.keys(enCopy)]) {
      expect(key).not.toMatch(/^card/)
    }
    for (const text of [...Object.values(esCopy), ...Object.values(enCopy)]) {
      expect(text).not.toMatch(/Sof[ií]a/)
    }
  })
  it('never shows a dollar figure or a percentage', () => {
    for (const text of [...Object.values(esCopy), ...Object.values(enCopy)]) {
      expect(text).not.toMatch(/[$%]/)
    }
  })
  it('says what the owner approved, in Spanish', () => {
    expect(esCopy).toMatchObject({
      'season.dic8': 'Día de la Madre · 8 de diciembre',
      'season.navidad': 'Navidad',
      'season.feb14': 'San Valentín · 14 de febrero',
      title: 'Regala un día de spa',
      subtitleTreatments: 'Gift cards por monto o con los tratamientos que tú elijas. Llega por correo en minutos, o el día que tú elijas.',
      cta: 'Regalar ahora',
      bookCta: 'Reservar mi cita',
    })
  })
  it('does not promise treatments where treatment cards are off', () => {
    for (const copy of [esCopy, enCopy]) {
      expect(copy.subtitleAmount).not.toMatch(/tratamiento|treatment/i)
      expect(copy.step1Amount).not.toMatch(/tratamiento|treatment/i)
    }
  })
})
