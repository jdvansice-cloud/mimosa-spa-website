import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The treatment menu is read through Next's data cache, which keeps an answer
// for an hour. A read the database did not answer must not be what it keeps:
// with the empty list kept, the menu pages showed no treatments for that hour.

vi.mock('@supabase/supabase-js', async () => (await import('@/lib/testing/unansweredDb')).supabaseModule)
// A cache that keeps what the reader returned, as Next's does (not the pass-through of the other tests).
vi.mock('next/cache', async () => (await import('@/lib/testing/keptDataCache')).nextCacheModule)

import { forgetKeptAnswers } from '@/lib/testing/keptDataCache'
import { db, failedReads, startDb } from '@/lib/testing/unansweredDb'
import { getVisibleTreatmentById, getVisibleTreatments, topPickIdsOrThrow } from './treatments'

const BODY = 1
const FACIALS = 2

const treatment = (id: number, name: string, programId: number, sortOrder: number, isVisible = true) => ({
  mindbody_service_id: id,
  service_name: name,
  program_id: programId,
  category: null,
  price: 85,
  duration: 60,
  description: null,
  show_booking_button: true,
  is_top_pick: false,
  sort_order: sortOrder,
  is_visible: isVisible,
})

const treatmentRows = () => [
  treatment(101, 'Aromaterapia 60', BODY, 1),
  // The same treatment at the other location: shown once.
  treatment(102, 'Aromaterapia 60', BODY, 2),
  treatment(201, 'Facial Hidratante', FACIALS, 3),
  treatment(301, 'Masaje Retirado', BODY, 4, false),
]

const names = (rows: Array<{ service_name: string }>) => rows.map((r) => r.service_name)

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  forgetKeptAnswers()
  startDb({ treatment_settings: treatmentRows() })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('getVisibleTreatments', () => {
  it.each(failedReads)('answers with no treatments when %s, and reads the menu on the next call', async (_why, { fail, recover }) => {
    fail()
    expect(await getVisibleTreatments([BODY, FACIALS])).toEqual([])

    recover()
    expect(names(await getVisibleTreatments([BODY, FACIALS]))).toEqual(['Aromaterapia 60', 'Facial Hidratante'])
  })

  it('says in the log why the menu came back empty', async () => {
    db.down = true
    await getVisibleTreatments([BODY])

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('the database did not answer')
  })

  it('keeps the menu: a second call, for other programs, does not read the database again', async () => {
    expect(names(await getVisibleTreatments([BODY]))).toEqual(['Aromaterapia 60'])
    expect(names(await getVisibleTreatments([FACIALS]))).toEqual(['Facial Hidratante'])

    expect(db.reads).toEqual(['treatment_settings'])
    expect(logged).not.toHaveBeenCalled()
  })

  it('keeps a menu with no visible treatments: that is an answer, not a failed read', async () => {
    db.tables.treatment_settings = [treatment(301, 'Masaje Retirado', BODY, 4, false)]

    expect(await getVisibleTreatments([BODY])).toEqual([])
    expect(await getVisibleTreatments([BODY])).toEqual([])
    expect(db.reads).toEqual(['treatment_settings'])
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('getVisibleTreatmentById', () => {
  it('finds the visible treatment by its Mindbody id, from the kept menu', async () => {
    expect((await getVisibleTreatmentById(201))?.service_name).toBe('Facial Hidratante')
    expect((await getVisibleTreatmentById(101))?.service_name).toBe('Aromaterapia 60')
    expect(db.reads).toEqual(['treatment_settings'])
  })

  it('answers null for a hidden or unknown treatment', async () => {
    expect(await getVisibleTreatmentById(301)).toBeNull()
    expect(await getVisibleTreatmentById(999)).toBeNull()
  })

  it('answers null when the menu could not be read', async () => {
    db.down = true
    expect(await getVisibleTreatmentById(101)).toBeNull()
  })
})

describe('topPickIdsOrThrow (the booking panel\'s recommendations)', () => {
  const starred = (row: ReturnType<typeof treatment>) => ({ ...row, is_top_pick: true })

  it('lists the starred treatments among the visible ones, in the menu\'s order', async () => {
    db.tables.treatment_settings = [
      starred(treatment(101, 'Aromaterapia 60', BODY, 1)),
      treatment(102, 'Piedras 60', BODY, 2),
      starred(treatment(201, 'Facial Hidratante', FACIALS, 3)),
      starred(treatment(301, 'Masaje Retirado', BODY, 4, false)),
    ]

    expect(await topPickIdsOrThrow()).toEqual([101, 201])
  })

  it('is an empty list when nothing is starred', async () => {
    expect(await topPickIdsOrThrow()).toEqual([])
  })

  it.each(failedReads)('rejects when %s: a failed read is not "nothing starred"', async (_why, { fail }) => {
    fail()
    await expect(topPickIdsOrThrow()).rejects.toThrow()
  })
})
