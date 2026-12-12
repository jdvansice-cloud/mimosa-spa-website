import { describe, it, expect } from 'vitest'
import { chunks, fail, MailerNotMigrated, READ_PAGE, readAll } from './readAll'

// Every read of the mailer's tables goes through readAll: page by page, moving
// on by the rows received, until a page comes back empty. A short page is not
// the end: the server may cap its answers below the page asked for.

/** A table of `total` rows served by a server that answers at most `cap` rows per request. */
function server(total: number, cap: number) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i + 1 }))
  const asked: Array<[number, number]> = []
  const page = (from: number, to: number) => {
    asked.push([from, to])
    const end = Math.min(to + 1, from + cap)
    return Promise.resolve({ data: rows.slice(from, end), error: null })
  }
  return { page, asked }
}

describe('readAll', () => {
  it('reads every row of a table larger than one page, and stops on the first empty page', async () => {
    const { page, asked } = server(2500, READ_PAGE)
    const rows = await readAll<{ id: number }>('rows', page)
    expect(rows).toHaveLength(2500)
    expect(rows.at(-1)).toEqual({ id: 2500 })
    expect(asked).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2500, 3499],
    ])
  })

  it('goes on past a short page: a server that answers 300 rows at a time still gives all of them, none twice', async () => {
    const { page, asked } = server(700, 300)
    const rows = await readAll<{ id: number }>('rows', page)
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 700 }, (_, i) => i + 1))
    expect(asked.map(([from]) => from)).toEqual([0, 300, 600, 700])
  })

  it('answers an empty table with no rows after one request', async () => {
    const { page, asked } = server(0, READ_PAGE)
    expect(await readAll('rows', page)).toEqual([])
    expect(asked).toHaveLength(1)
  })

  it('throws, naming the read, when a page fails, even after rows came in', async () => {
    let calls = 0
    const page = () =>
      Promise.resolve(
        calls++ === 0
          ? { data: [{ id: 1 }], error: null }
          : { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
      )
    await expect(readAll('consent rows', page)).rejects.toThrow('consent rows: canceling statement due to statement timeout')
  })

  it('throws MailerNotMigrated for a table or column the database does not have yet', async () => {
    const page = () => Promise.resolve({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.email_sends'" } })
    const read = readAll('sends', page)
    await expect(read).rejects.toBeInstanceOf(MailerNotMigrated)
  })
})

describe('fail', () => {
  it('throws a plain error with the read named, or MailerNotMigrated for a missing table or column', () => {
    expect(() => fail({ message: 'boom' }, 'offers')).toThrow('offers: boom')
    expect(() => fail({ message: 'boom' }, 'offers')).not.toThrow(MailerNotMigrated)
    expect(() => fail({ code: '42P01', message: 'relation does not exist' }, 'offers')).toThrow(MailerNotMigrated)
    expect(() => fail({ code: '42703', message: 'column email_offers.flow does not exist' }, 'offers')).toThrow(MailerNotMigrated)
  })
})

describe('chunks', () => {
  it('splits a list into groups of at most the size given, in order', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunks([], 500)).toEqual([])
  })
})
