import { beforeEach, describe, it, expect, vi } from 'vitest'

// What the database answers: a Supabase query is awaited for { data, error }.
const db = vi.hoisted(() => ({
  treatments: { data: [] as unknown, error: null as { message: string } | null },
  promotions: { data: [] as unknown, error: null as { message: string } | null },
  /** When set, the client the readers get (an in-memory table set), instead of the canned answers. */
  client: null as unknown,
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    if (db.client) return db.client
    const query = (result: unknown) => {
      const q: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko),
      }
      for (const m of ['select', 'eq', 'gte', 'order', 'in']) q[m] = () => q
      return q
    }
    return {
      from: (table: string) => query(table === 'promotions' ? db.promotions : db.treatments),
      rpc: async () => ({ data: [], error: null }),
    }
  },
}))
// Calls through every time, like a cold cache.
vi.mock('next/cache', () => ({ unstable_cache: (fn: (...a: unknown[]) => unknown) => fn }))
vi.mock('@/lib/site-images', () => ({ getSiteImages: async () => ({}) }))

import {
  categoryPhotoKey,
  getStripPromotions,
  getStripTreatments,
  includedTreatments,
  pickStripTreatments,
  stripPromotionsOrThrow,
  stripTreatmentsOrThrow,
} from './strip'
import type { TreatmentRow } from '@/lib/treatments'
import { fakeSupabase, type FakeTables } from '@/lib/testing/fakeSupabase'
import { withoutColumns } from '@/lib/testing/missingColumn'

beforeEach(() => {
  db.treatments = { data: [], error: null }
  db.promotions = { data: [], error: null }
  db.client = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the strip readers for a cache that must not keep a failure', () => {
  it('treatments: before the migration (missing columns) give none, not a throw', async () => {
    db.treatments = { data: null, error: { message: 'column treatment_settings.home_rank does not exist' } }
    await expect(stripTreatmentsOrThrow()).resolves.toEqual([])
  })

  it('treatments: throw on any other read error', async () => {
    db.treatments = { data: null, error: { message: 'connection reset' } }
    await expect(stripTreatmentsOrThrow()).rejects.toThrow('connection reset')
  })

  it('promotions: throw on a read error', async () => {
    db.promotions = { data: null, error: { message: 'connection reset' } }
    await expect(stripPromotionsOrThrow()).rejects.toThrow('connection reset')
  })

  it('the page’s readers still answer none for that call', async () => {
    db.treatments = { data: null, error: { message: 'connection reset' } }
    db.promotions = { data: null, error: { message: 'connection reset' } }
    await expect(getStripTreatments()).resolves.toEqual([])
    await expect(getStripPromotions()).resolves.toEqual([])
  })

  it('read lists come through', async () => {
    db.promotions = {
      data: [
        { id: 'p1', title_es: 'Promo', title_en: null, price: '99', duration_minutes: 90, image_url: null, mindbody_service_ids: [5, 6], valid_until: '2026-12-31', description_es: '<p>Dos &amp; dos</p>', description_en: null },
      ],
      error: null,
    }
    // treatment_settings: the names of its treatments.
    db.treatments = { data: [{ mindbody_service_id: 5, service_name: 'Relax' }, { mindbody_service_id: 6, service_name: 'Facial' }], error: null }
    const [p] = await stripPromotionsOrThrow()
    expect(p).toMatchObject({ id: 'p1', priceCents: 9900, serviceIds: [5, 6], bookableOnline: true })
    expect(p).toMatchObject({ descriptionEs: 'Dos & dos', descriptionEn: '', includes: ['Relax', 'Facial'] })
  })

  it('promotions: throw when their treatments’ names cannot be read', async () => {
    db.promotions = {
      data: [{ id: 'p1', title_es: 'Promo', title_en: null, price: '99', duration_minutes: 90, image_url: null, mindbody_service_ids: [5], valid_until: '2026-12-31', description_es: null, description_en: null }],
      error: null,
    }
    db.treatments = { data: null, error: { message: 'connection reset' } }
    await expect(stripPromotionsOrThrow()).rejects.toThrow('connection reset')
  })
})

// A link-only promotion (hidden) is reached only from an email's link: never on the strip,
// nor in the booking panel's list, which is the same read. Before 20261212_mailer.sql
// has added the columns, the strip lists every promotion, as it does today.
describe('link-only promotions and the strip', () => {
  const promoRow = (id: string, extra: Record<string, unknown> = {}) => ({
    id, title_es: `Promo ${id}`, title_en: null, price: '59', duration_minutes: 60, image_url: null,
    mindbody_service_ids: [5], valid_until: '2999-12-31', description_es: null, description_en: null,
    is_active: true, sort_order: 0, ...extra,
  })
  const tables = (): FakeTables => ({
    promotions: [
      promoRow('visible', { hidden: false, weekdays: null }),
      promoRow('oferta', { hidden: true, weekdays: [1, 2, 3, 4] }),
      promoRow('semana', { hidden: false, weekdays: [4, 1, 2, 3] }),
    ],
    treatment_settings: [{ mindbody_service_id: 5, service_name: 'Relax' }],
  })

  it('never lists a hidden promotion, and carries the days of the others', async () => {
    db.client = fakeSupabase(tables())
    const list = await stripPromotionsOrThrow()
    expect(list.map((p) => p.id)).toEqual(['visible', 'semana'])
    expect(list.map((p) => p.weekdays)).toEqual([null, [1, 2, 3, 4]])
  })

  it('before the migration (no such columns): reads again without them and lists every promotion, any day', async () => {
    const asked: string[] = []
    const t = tables()
    for (const r of t.promotions) {
      delete r.hidden
      delete r.weekdays
    }
    db.client = withoutColumns(fakeSupabase(t), 'promotions', ['hidden', 'weekdays'], asked)
    const list = await stripPromotionsOrThrow()
    expect(list.map((p) => p.id)).toEqual(['visible', 'oferta', 'semana'])
    expect(list.every((p) => p.weekdays === null)).toBe(true)
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('hidden')
    expect(asked[1]).not.toContain('hidden')
  })

  it('another read error is still thrown, never taken for a missing column', async () => {
    db.client = fakeSupabase(tables(), { readFails: (table) => table === 'promotions' })
    await expect(stripPromotionsOrThrow()).rejects.toThrow('the database did not answer')
  })
})

type Row = TreatmentRow & { is_visible?: boolean; home_rank: number | null; home_image_url: string | null }

const photos = {
  category_body_treatments: 'body.jpg',
  category_facial_treatments: 'facial.jpg',
  category_packages: 'packages.jpg',
}

function row(id: number, over: Partial<Row> = {}): Row {
  return {
    mindbody_service_id: id,
    service_name: `T${id}`,
    program_id: 1,
    category: 'Tratamientos Corporales',
    price: 50,
    duration: 60,
    description: null,
    show_booking_button: true,
    is_top_pick: false,
    sort_order: id,
    is_visible: true,
    home_rank: null,
    home_image_url: null,
    ...over,
  }
}

describe('categoryPhotoKey', () => {
  it('maps categories to site photo keys', () => {
    expect(categoryPhotoKey('Tratamientos Faciales')).toBe('category_facial_treatments')
    expect(categoryPhotoKey('Paquetes Deluxe')).toBe('category_packages')
    expect(categoryPhotoKey('Tratamientos Corporales')).toBe('category_body_treatments')
    expect(categoryPhotoKey('TAI')).toBe('category_body_treatments')
    expect(categoryPhotoKey(null)).toBe('category_body_treatments')
  })
})

describe('includedTreatments (what the ⓘ of a promotion lists)', () => {
  const names = new Map([
    [51, 'Mimosa Relax - 60 min'],
    [71, 'Facial de Limpieza Express  - 30 min'],
  ])
  it('names each treatment once, in the promotion order, a repeated one with ×N', () => {
    expect(includedTreatments([51, 71, 51], names)).toEqual(['Mimosa Relax - 60 min ×2', 'Facial de Limpieza Express - 30 min'])
  })
  it('leaves out an id with no name, and gives nothing for no ids', () => {
    expect(includedTreatments([999, 51], names)).toEqual(['Mimosa Relax - 60 min'])
    expect(includedTreatments([], names)).toEqual([])
  })
})

describe('pickStripTreatments', () => {
  it('carries the menu description as plain text, empty when there is none', () => {
    const out = pickStripTreatments(
      [row(1, { home_rank: 1, description: '<p style="text-align: left">Pura serenidad &amp; calma.</p>' }), row(2, { home_rank: 2, description: null })],
      [],
      photos
    )
    expect(out.map(t => t.description)).toEqual(['Pura serenidad & calma.', ''])
  })

  it('puts ranked rows in rank order', () => {
    const out = pickStripTreatments([row(1, { home_rank: 2 }), row(2, { home_rank: 1 }), row(3)], [3], photos)
    expect(out.map(t => t.id)).toEqual([2, 1])
    expect(out.map(t => t.rank)).toEqual([1, 2])
  })

  it('drops a ranked row that is not visible and keeps the rest in order', () => {
    const out = pickStripTreatments(
      [row(1, { home_rank: 1 }), row(2, { home_rank: 2, is_visible: false }), row(3, { home_rank: 3 })],
      [],
      photos
    )
    expect(out.map(t => t.id)).toEqual([1, 3])
  })

  it('falls back to the most-booked order, skipping invisible or unknown ids, max 6', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7, 8].map(i => row(i, i === 2 ? { is_visible: false } : {}))
    const out = pickStripTreatments(rows, [8, 2, 99, 7, 6, 5, 4, 3, 1], photos)
    expect(out.map(t => t.id)).toEqual([8, 7, 6, 5, 4, 3])
    expect(out.every(t => t.rank === null)).toBe(true)
  })

  it('caps ranked rows at 6', () => {
    const rows = [1, 2, 3, 4, 5, 6].map(i => row(i, { home_rank: i }))
    expect(pickStripTreatments(rows, [], photos)).toHaveLength(6)
  })

  it('home_image_url beats the category photo', () => {
    const out = pickStripTreatments(
      [row(1, { home_rank: 1, home_image_url: 'own.jpg' }), row(2, { home_rank: 2, category: 'Tratamientos Faciales' })],
      [],
      photos
    )
    expect(out[0].photo).toBe('own.jpg')
    expect(out[1].photo).toBe('facial.jpg')
  })

  it('converts price to cents and keeps duration minutes', () => {
    const [t] = pickStripTreatments([row(1, { home_rank: 1, price: 109, duration: 90 })], [], photos)
    expect(t.priceCents).toBe(10900)
    expect(t.durationMinutes).toBe(90)
    expect(t.name).toBe('T1')
  })
})
