import { describe, it, expect } from 'vitest'
import { strayAddressNote } from './strayAddress'

// About twice a day something asks the site for /es/null (or /en/null, or
// /null): the word a program writes when it builds an address from a value it
// does not have. No page of the site holds that address, and five visits with
// a real browser did not ask for it (8 Dec 2026). The log keeps only the path
// of a request, so it cannot say who asks. This line can: it says what kind of
// request it is, from which page, and with which program.

const request = (path: string, headers: Record<string, string> = {}) => ({
  nextUrl: { pathname: path },
  headers: new Headers(headers),
})

describe('the note about a request for an address that is no address', () => {
  it('says nothing for a real page', () => {
    for (const path of ['/', '/es', '/es/reservar', '/en/menu/faciales', '/es/nullable', '/es/null/more']) {
      expect(strayAddressNote(request(path)), path).toBeNull()
    }
  })

  it('is written for the three addresses seen in the live log, and for "undefined"', () => {
    for (const path of ['/null', '/es/null', '/en/null', '/es/undefined']) {
      expect(strayAddressNote(request(path)), path).toContain(`Stray address ${path}:`)
    }
  })

  it('says what kind of request it is, from which page and with which program', () => {
    const note = strayAddressNote(
      request('/es/null', {
        'sec-fetch-dest': 'image',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-site': 'same-origin',
        accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        referer: 'https://www.mimosaretreat.com/es/reservar',
        'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
      })
    )

    expect(note).toBe(
      'Stray address /es/null: asked as image (no-cors, same-origin); router no; ' +
        'accept image/avif,image/webp,image/apng,image/s; ' +
        'from www.mimosaretreat.com/es/reservar; ' +
        'by Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
    )
  })

  it('tells a link the site pre-loads from a link someone opens', () => {
    const preloaded = strayAddressNote(request('/es/null', { rsc: '1', 'next-router-prefetch': '1' }))
    const opened = strayAddressNote(request('/es/null', { rsc: '1' }))

    expect(preloaded).toContain('router pre-load;')
    expect(opened).toContain('router page;')
  })

  it('keeps what could name a person or open a private page out of the log', () => {
    const note = strayAddressNote(
      request('/es/null', {
        // A gift page is opened with a secret code in its address, and an
        // address can carry an email after the question mark.
        referer: 'https://www.mimosaretreat.com/gift/3f9c2a7e1b5d4c6f8a0b/print?email=ana%40example.com',
        'user-agent': 'x'.repeat(400),
      })
    )

    expect(note).toContain('from www.mimosaretreat.com/gift/…;')
    expect(note).not.toContain('3f9c2a7e1b5d4c6f8a0b')
    expect(note).not.toContain('ana')
    expect(note!.length).toBeLessThan(400)
  })

  it('says so when the request tells nothing about itself', () => {
    expect(strayAddressNote(request('/null'))).toBe(
      'Stray address /null: asked as ? (?, ?); router no; accept ?; from ?; by ?'
    )
  })

  it('does not fail on a page address that is not an address', () => {
    expect(strayAddressNote(request('/es/null', { referer: 'not an address' }))).toContain('from ?;')
  })
})
