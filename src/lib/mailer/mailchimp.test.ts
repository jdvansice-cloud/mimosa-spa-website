import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'
import {
  changedMembers,
  getMember,
  isNotMember,
  mailchimpConfig,
  MailchimpError,
  setTags,
  subscriberHash,
  unsubscribeMember,
  upsertMember,
  type MailchimpConfig,
} from './mailchimp'

// The owner's Mailchimp audience, through Mailchimp's Marketing API v3. The
// calls are checked against a replaced fetch: nothing here reaches Mailchimp.

const C: MailchimpConfig = { apiKey: 'abc123-us21', listId: 'LIST1', dc: 'us21' }
const md5 = (s: string) => createHash('md5').update(s).digest('hex')
const HASH = md5('ana@gmail.com')
const BASE = 'https://us21.api.mailchimp.com/3.0/lists/LIST1/members'

type Call = { method: string; url: URL; body: unknown; auth: string | null }
let calls: Call[]
let answers: Array<(c: Call) => Response>

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const answer = (...list: Array<Response | ((c: Call) => Response)>) => {
  answers = list.map((a) => (typeof a === 'function' ? a : () => a.clone()))
}

beforeEach(() => {
  calls = []
  answers = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      const call: Call = {
        method: init?.method ?? 'GET',
        url: new URL(String(input)),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: headers.get('authorization'),
      }
      calls.push(call)
      const next = answers.length > 1 ? answers.shift()! : answers[0]
      if (!next) throw new Error('no answer set for this call')
      return next(call)
    })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('mailchimpConfig', () => {
  it('reads the key and the audience; the data center is the text after the last dash of the key', () => {
    vi.stubEnv('MAILCHIMP_API_KEY', 'abc-us21')
    vi.stubEnv('MAILCHIMP_LIST_ID', 'LIST1')
    expect(mailchimpConfig()).toEqual({ apiKey: 'abc-us21', listId: 'LIST1', dc: 'us21' })
  })

  it.each([
    ['no key', '', 'LIST1'],
    ['no audience', 'abc-us21', ''],
    ['a key without a data center', 'abcus21', 'LIST1'],
    ['a key ending in a dash', 'abc-', 'LIST1'],
    ['a data center that is not a plain name', 'abc-us21.evil.com/x', 'LIST1'],
  ])('is null with %s', (_what, key, list) => {
    vi.stubEnv('MAILCHIMP_API_KEY', key)
    vi.stubEnv('MAILCHIMP_LIST_ID', list)
    expect(mailchimpConfig()).toBeNull()
  })
})

describe('subscriberHash', () => {
  it('is the md5 of the lowercased, trimmed address', () => {
    expect(subscriberHash(' Ana@Gmail.com ')).toBe(md5('ana@gmail.com'))
    expect(subscriberHash('ana@gmail.com')).toBe(HASH)
  })
})

describe('upsertMember', () => {
  it('PUTs the member by its hash, subscribed only if new, with the first name, and never sends a status', async () => {
    answer(json(200, { status: 'subscribed' }), new Response(null, { status: 204 }))
    await upsertMember(C, { email: ' Ana@Gmail.com ', firstName: ' Ana ', tags: ['cliente'] })
    expect(calls).toHaveLength(2)
    const [put, tags] = calls
    expect(put.method).toBe('PUT')
    expect(`${put.url.origin}${put.url.pathname}`).toBe(`${BASE}/${HASH}`)
    expect(put.url.searchParams.get('skip_merge_validation')).toBe('true')
    expect(put.body).toEqual({ email_address: 'ana@gmail.com', status_if_new: 'subscribed', merge_fields: { FNAME: 'Ana' } })
    expect(put.auth).toBe(`Basic ${Buffer.from(`mimosa:${C.apiKey}`).toString('base64')}`)
    expect(tags.method).toBe('POST')
    expect(`${tags.url.origin}${tags.url.pathname}`).toBe(`${BASE}/${HASH}/tags`)
    expect(tags.body).toEqual({ tags: [{ name: 'cliente', status: 'active' }] })
  })

  it('sends no first name when there is none, and no tags call without tags', async () => {
    answer(json(200, { status: 'subscribed' }))
    await upsertMember(C, { email: 'ana@gmail.com', firstName: null, tags: [] })
    expect(calls).toHaveLength(1)
    expect(calls[0].body).toEqual({ email_address: 'ana@gmail.com', status_if_new: 'subscribed' })
  })

  it('throws a MailchimpError carrying the status, with no address in its message', async () => {
    answer(json(400, { title: 'Invalid Resource', detail: 'ana@gmail.com looks fake or invalid, please enter a real email address.' }))
    const error = await upsertMember(C, { email: 'ana@gmail.com', firstName: 'Ana', tags: [] }).catch((e) => e)
    expect(error).toBeInstanceOf(MailchimpError)
    expect(error.status).toBe(400)
    expect(error.message).toContain('Invalid Resource')
    expect(error.message).not.toContain('ana@gmail.com')
    expect(error.message).not.toContain(HASH)
  })
})

describe('setTags', () => {
  it('POSTs the tags with their status', async () => {
    answer(new Response(null, { status: 204 }))
    await setTags(C, 'Ana@Gmail.com', [
      { name: 'booked', status: 'active' },
      { name: 'cliente', status: 'inactive' },
    ])
    expect(calls[0].method).toBe('POST')
    expect(calls[0].url.pathname).toBe(`/3.0/lists/LIST1/members/${HASH}/tags`)
    expect(calls[0].body).toEqual({ tags: [{ name: 'booked', status: 'active' }, { name: 'cliente', status: 'inactive' }] })
  })

  it('throws on a member Mailchimp does not have; isNotMember tells that apart', async () => {
    answer(json(404, { title: 'Resource Not Found' }))
    const error = await setTags(C, 'ana@gmail.com', [{ name: 'booked', status: 'active' }]).catch((e) => e)
    expect(isNotMember(error)).toBe(true)
    expect(isNotMember(new MailchimpError(500, 'Internal', 'tags', ''))).toBe(false)
    expect(isNotMember(new Error('404'))).toBe(false)
  })
})

describe('unsubscribeMember', () => {
  it('PATCHes the status to unsubscribed', async () => {
    answer(json(200, { status: 'unsubscribed' }))
    await unsubscribeMember(C, ' ANA@gmail.com')
    expect(calls[0].method).toBe('PATCH')
    expect(calls[0].url.pathname).toBe(`/3.0/lists/LIST1/members/${HASH}`)
    expect(calls[0].body).toEqual({ status: 'unsubscribed' })
  })

  it('a member Mailchimp does not have is fine', async () => {
    answer(json(404, { title: 'Resource Not Found' }))
    await expect(unsubscribeMember(C, 'ana@gmail.com')).resolves.toBeUndefined()
  })

  it('any other failure throws', async () => {
    answer(json(503, { title: 'Service Unavailable' }))
    await expect(unsubscribeMember(C, 'ana@gmail.com')).rejects.toBeInstanceOf(MailchimpError)
  })
})

describe('getMember', () => {
  it('answers the status, the first name and the tag names', async () => {
    answer(json(200, { status: 'subscribed', merge_fields: { FNAME: 'Ana', LNAME: 'X' }, tags: [{ id: 1, name: 'cliente' }] }))
    expect(await getMember(C, 'Ana@Gmail.com')).toEqual({ status: 'subscribed', firstName: 'Ana', tags: ['cliente'] })
    expect(calls[0].method).toBe('GET')
    expect(calls[0].url.pathname).toBe(`/3.0/lists/LIST1/members/${HASH}`)
  })

  it('is null for a member Mailchimp does not have', async () => {
    answer(json(404, { title: 'Resource Not Found' }))
    expect(await getMember(C, 'ana@gmail.com')).toBeNull()
  })

  it('an empty first name reads as none', async () => {
    answer(json(200, { status: 'unsubscribed', merge_fields: { FNAME: '' } }))
    expect(await getMember(C, 'ana@gmail.com')).toEqual({ status: 'unsubscribed', firstName: null, tags: [] })
  })
})

describe('changedMembers', () => {
  const member = (n: number) => ({
    email_address: `u${n}@x.com`,
    status: 'unsubscribed',
    last_changed: '2026-12-11T10:00:00+00:00',
    timestamp_opt: n % 2 ? '2026-01-01T10:00:00+00:00' : '',
    timestamp_signup: '',
    ip_signup: '',
    ip_opt: '',
  })

  it('asks for the members of one status changed since the time, 1000 at a time, oldest change first', async () => {
    answer(json(200, { members: [member(1)], total_items: 1 }))
    const out = await changedMembers(C, { sinceIso: '2026-12-11T07:00:00.000Z', status: 'unsubscribed' })
    const q = calls[0].url.searchParams
    expect(calls[0].method).toBe('GET')
    expect(calls[0].url.pathname).toBe('/3.0/lists/LIST1/members')
    expect(q.get('status')).toBe('unsubscribed')
    expect(q.get('since_last_changed')).toBe('2026-12-11T07:00:00+00:00')
    expect(q.get('count')).toBe('1000')
    expect(q.get('offset')).toBe('0')
    expect(q.get('sort_field')).toBe('last_changed')
    expect(q.get('sort_dir')).toBe('ASC')
    expect(out).toEqual([
      {
        email: 'u1@x.com',
        status: 'unsubscribed',
        changedAt: '2026-12-11T10:00:00+00:00',
        optedInAt: '2026-01-01T10:00:00+00:00',
        formSignUp: false,
      },
    ])
    expect(q.get('fields')).toContain('members.ip_opt')
    expect(q.get('fields')).toContain('members.ip_signup')
  })

  it('a member with the sign-up or opt-in IP Mailchimp\'s form records came through the form', async () => {
    answer(
      json(200, {
        members: [
          { ...member(1), ip_opt: '190.140.1.2' },
          { ...member(2), ip_signup: '190.140.1.3' },
          { ...member(3), ip_opt: '', ip_signup: '' },
        ],
        total_items: 3,
      })
    )
    const out = await changedMembers(C, { sinceIso: '2026-12-11T07:00:00.000Z', status: 'subscribed' })
    expect(out.map((m) => m.formSignUp)).toEqual([true, true, false])
  })

  it('pages through more than 1000 members by offset', async () => {
    const all = Array.from({ length: 1500 }, (_, i) => member(i))
    answer((c) => {
      const offset = Number(c.url.searchParams.get('offset'))
      const count = Number(c.url.searchParams.get('count'))
      return json(200, { members: all.slice(offset, offset + count), total_items: all.length })
    })
    const out = await changedMembers(C, { sinceIso: '2026-12-11T07:00:00.000Z', status: 'unsubscribed' })
    expect(out).toHaveLength(1500)
    expect(new Set(out.map((m) => m.email)).size).toBe(1500)
    expect(calls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '1000'])
    expect(out[0].optedInAt).toBeNull()
  })

  it('moves on by the members received, until a page comes back empty, when the total is not given', async () => {
    const all = Array.from({ length: 5 }, (_, i) => member(i))
    // A server that hands back at most 2 members, whatever the count asked for.
    answer((c) => {
      const offset = Number(c.url.searchParams.get('offset'))
      return json(200, { members: all.slice(offset, offset + 2) })
    })
    const out = await changedMembers(C, { sinceIso: '2026-12-11T07:00:00.000Z', status: 'cleaned' })
    expect(out).toHaveLength(5)
    expect(calls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '2', '4', '5'])
  })

  it('throws when a page fails, rather than answering with the pages before it', async () => {
    answer(json(200, { members: [member(1)], total_items: 2 }), json(500, { title: 'Internal Server Error' }))
    await expect(changedMembers(C, { sinceIso: '2026-12-11T07:00:00.000Z', status: 'subscribed' })).rejects.toBeInstanceOf(
      MailchimpError
    )
  })
})
