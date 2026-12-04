import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The uploaded images and their variants are read through Next's data cache,
// which keeps an answer for an hour. A read the database did not answer must
// not be what it keeps: with "no images" kept, the site showed the stock
// default pictures for that hour, and with "no variants" kept, a slot that only
// has variant photos did too.

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, failedReads, startDb } from '@/lib/testing/unansweredDb'
import { DEFAULT_IMAGES, getSiteImage, getSiteImages } from './site-images'

const UPLOADED_LOGO = 'https://cdn.example.com/logo.png'
const UPLOADED_HERO = 'https://cdn.example.com/hero.jpg'
const HERO_VARIANT = 'https://cdn.example.com/hero-2.jpg'
const COUPLES_VARIANT = 'https://cdn.example.com/parejas-1.jpg'

const imageTables = () => ({
  site_images: [
    { key: 'logo', image_url: UPLOADED_LOGO, is_active: true },
    { key: 'hero_banner', image_url: UPLOADED_HERO, is_active: true },
    { key: 'about_image_1', image_url: 'https://cdn.example.com/retired.jpg', is_active: false },
  ],
  site_image_variants: [
    { image_key: 'hero_banner', image_url: HERO_VARIANT, is_active: true, sort_order: 1 },
    // A slot with variant photos only: what it shows depends on the variants read alone.
    { image_key: 'category_parejas', image_url: COUPLES_VARIANT, is_active: true, sort_order: 1 },
    { image_key: 'logo', image_url: 'https://cdn.example.com/logo-retired.png', is_active: false, sort_order: 2 },
  ],
})

const readsOf = (table: string) => db.reads.filter((t) => t === table).length

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  startDb(imageTables())
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getSiteImage', () => {
  it.each(failedReads)('answers with the default image when %s, and with the uploaded one on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getSiteImage('logo')).toBe('/logo.png')

    recover()
    expect(await getSiteImage('logo')).toBe(UPLOADED_LOGO)
    expect(await getSiteImage('category_parejas')).toBe(COUPLES_VARIANT)
  })

  it('says in the log why the default images went out', async () => {
    db.down = ['site_images']
    await getSiteImage('logo')

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps the images: later calls do not read the database again', async () => {
    expect(await getSiteImage('logo')).toBe(UPLOADED_LOGO)
    expect([UPLOADED_HERO, HERO_VARIANT]).toContain(await getSiteImage('hero_banner'))
    expect(await getSiteImages(['logo', 'category_parejas', 'about_image_1'])).toEqual({
      logo: UPLOADED_LOGO,
      category_parejas: COUPLES_VARIANT,
      about_image_1: DEFAULT_IMAGES.about_image_1,
    })

    expect(db.reads).toEqual(['site_images', 'site_image_variants'])
    expect(logged).not.toHaveBeenCalled()
  })

  it('keeps "nothing uploaded": that is an answer, not a failed read', async () => {
    db.tables.site_images = []
    db.tables.site_image_variants = []

    expect(await getSiteImage('logo')).toBe('/logo.png')
    expect(await getSiteImage('logo')).toBe('/logo.png')
    expect(db.reads).toEqual(['site_images', 'site_image_variants'])
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('getSiteImages', () => {
  it.each(failedReads)('answers with the default images when %s, and with the uploaded ones on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getSiteImages(['logo', 'category_parejas'])).toEqual({
      logo: '/logo.png',
      category_parejas: DEFAULT_IMAGES.category_parejas,
    })

    recover()
    expect(await getSiteImages(['logo', 'category_parejas'])).toEqual({
      logo: UPLOADED_LOGO,
      category_parejas: COUPLES_VARIANT,
    })
  })
})

describe('the variants read', () => {
  it('is not kept as "no variants" when it fails: that call shows the uploaded images, and the next call reads the variants', async () => {
    db.down = ['site_image_variants']
    expect(await getSiteImages(['logo', 'hero_banner', 'category_parejas'])).toEqual({
      logo: UPLOADED_LOGO,
      hero_banner: UPLOADED_HERO,
      category_parejas: DEFAULT_IMAGES.category_parejas,
    })

    db.down = false
    expect(await getSiteImage('category_parejas')).toBe(COUPLES_VARIANT)
    // The uploaded images were read, so they were kept: only the variants were asked for again.
    expect(readsOf('site_images')).toBe(1)
    expect(readsOf('site_image_variants')).toBe(2)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('shows the variants, for that call, when it is the uploaded images that could not be read', async () => {
    db.down = ['site_images']

    expect(await getSiteImages(['logo', 'category_parejas'])).toEqual({
      logo: '/logo.png',
      category_parejas: COUPLES_VARIANT,
    })
  })

  // Before migration 20260905 the table is not there: no variants, no error, and no hourly retry storm.
  it('takes a database without the variants table as "no variants", and keeps that', async () => {
    db.missing = ['site_image_variants']

    expect(await getSiteImages(['logo', 'hero_banner', 'category_parejas'])).toEqual({
      logo: UPLOADED_LOGO,
      hero_banner: UPLOADED_HERO,
      category_parejas: DEFAULT_IMAGES.category_parejas,
    })
    expect(await getSiteImage('hero_banner')).toBe(UPLOADED_HERO)
    expect(db.reads).toEqual(['site_images', 'site_image_variants'])
    expect(logged).not.toHaveBeenCalled()
  })
})
