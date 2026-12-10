import { beforeEach, describe, it, expect, vi } from 'vitest'

// What the database answers: a Supabase query is awaited for { data, error }.
const db = vi.hoisted(() => ({
  treatments: { data: [] as unknown, error: null as { message: string } | null },
  promotions: { data: [] as unknown, error: null as { message: string } | null },
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    const query = (result: unknown) => {
      const q: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko),
      }
      for (const m of ['select', 'eq', 'gte', 'order']) q[m] = () => q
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
  pickStripTreatments,
  stripPromotionsOrThrow,
  stripTreatmentsOrThrow,
} from './strip'
import type { TreatmentRow } from '@/lib/treatments'

beforeEach(() => {
  db.treatments = { data: [], error: null }
  db.promotions = { data: [], error: null }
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
        { id: 'p1', title_es: 'Promo', title_en: null, price: '99', duration_minutes: 90, image_url: null, mindbody_service_ids: [5, 6], valid_until: '2026-12-31' },
      ],
      error: null,
    }
    const [p] = await stripPromotionsOrThrow()
    expect(p).toMatchObject({ id: 'p1', priceCents: 9900, serviceIds: [5, 6], bookableOnline: true })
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

describe('pickStripTreatments', () => {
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
