import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({
  /** site_images rows whose key matches the upload. */
  rows: [] as Array<Record<string, unknown>>,
  updateError: null as { message: string } | null,
  uploaded: [] as string[],
}))
const revalidateTag = vi.hoisted(() => vi.fn())

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    // Answers the way PostgREST does: .single() is an error on zero rows,
    // .maybeSingle() is a null row.
    const q = {
      update: () => q,
      eq: () => q,
      select: () => q,
      single: async () => {
        if (db.updateError) return { data: null, error: db.updateError }
        if (db.rows.length === 1) return { data: db.rows[0], error: null }
        return { data: null, error: { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' } }
      },
      maybeSingle: async () => {
        if (db.updateError) return { data: null, error: db.updateError }
        return { data: db.rows[0] ?? null, error: null }
      },
    }
    return {
      from: () => q,
      storage: {
        from: () => ({
          upload: async (name: string) => {
            db.uploaded.push(name)
            return { error: null }
          },
          getPublicUrl: (name: string) => ({ data: { publicUrl: `https://cdn.test/${name}` } }),
        }),
      },
    }
  },
}))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: async () => null }))
vi.mock('next/cache', () => ({
  revalidateTag,
  unstable_cache: (fn: unknown) => fn,
}))

import { POST } from './route'

const upload = (key: string) => {
  const body = new FormData()
  body.append('file', new File([new Uint8Array([1, 2, 3])], 'madres.webp', { type: 'image/webp' }))
  body.append('key', key)
  return POST(new NextRequest('http://localhost/api/admin/site-images/upload', { method: 'POST', body }))
}

describe('POST /api/admin/site-images/upload', () => {
  beforeEach(() => {
    db.rows = []
    db.updateError = null
    db.uploaded = []
    revalidateTag.mockReset()
  })

  // Gift card and membership settings keep the image in their own tables:
  // they upload here only to store the file and get its address back.
  it('returns the stored image when its key has no row in site_images', async () => {
    const res = await upload('giftcard_image')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.url).toMatch(/^https:\/\/cdn\.test\/site-images\/giftcard_image_\d+\.webp$/)
    expect(json.data).toBeNull()
    expect(db.uploaded).toHaveLength(1)
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('saves the new image on the site_images row when the key has one', async () => {
    db.rows = [{ key: 'home_hero', image_url: 'https://cdn.test/new.webp' }]

    const res = await upload('home_hero')

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toEqual(db.rows[0])
    expect(json.url).toMatch(/site-images\/home_hero_\d+\.webp$/)
    expect(revalidateTag).toHaveBeenCalledWith('site-images', { expire: 0 })
  })

  it('reports a failure when the database refuses the update', async () => {
    db.updateError = { message: 'permission denied for table site_images' }

    const res = await upload('home_hero')

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({
      error: 'Database update failed: permission denied for table site_images',
    })
  })
})
