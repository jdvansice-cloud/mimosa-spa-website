import { createHash } from 'crypto'

// The owner's Mailchimp audience (Marketing API v3, plain fetch): the monthly
// newsletter and the Arrocha welcome series go from there. Server-only (node
// crypto, the API key). A member is named in a call by the md5 of its address;
// an error never carries an address or that md5 (the log reads errors).

export interface MailchimpConfig {
  apiKey: string
  listId: string
  /** The data center: the text after the last '-' of the key ("us21"). */
  dc: string
}

/** Who a member is on Mailchimp's side, as the sync reads it. */
export interface MailchimpMember {
  status: string
  firstName: string | null
  tags: string[]
}

const PAGE = 1000
const TIMEOUT_MS = 30_000

/** Null without MAILCHIMP_API_KEY or MAILCHIMP_LIST_ID, or when the key names no data center. */
export function mailchimpConfig(): MailchimpConfig | null {
  const apiKey = (process.env.MAILCHIMP_API_KEY ?? '').trim()
  const listId = (process.env.MAILCHIMP_LIST_ID ?? '').trim()
  const dc = apiKey.slice(apiKey.lastIndexOf('-') + 1)
  // The data center goes into the host name: a plain name or nothing.
  if (!apiKey || !listId || !apiKey.includes('-') || !/^[a-z0-9]+$/i.test(dc)) return null
  return { apiKey, listId, dc }
}

/** Mailchimp's id for a member: the md5 of the lowercased address. */
export function subscriberHash(email: string): string {
  return createHash('md5').update(email.trim().toLowerCase()).digest('hex')
}

// Any address in Mailchimp's words is written as [address].
const noAddress = (s: string) => s.replace(/\S+@\S+/g, '[address]')

export class MailchimpError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    what: string,
    detail: string
  ) {
    super(`Mailchimp ${what}: ${status}${title ? ` ${title}` : ''}${detail ? ` (${noAddress(detail)})` : ''}`)
    this.name = 'MailchimpError'
  }
}

/** The member is not in the audience (Mailchimp's 404). */
export function isNotMember(e: unknown): boolean {
  return e instanceof MailchimpError && e.status === 404
}

async function call<T>(c: MailchimpConfig, what: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://${c.dc}.api.mailchimp.com/3.0/lists/${encodeURIComponent(c.listId)}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`mimosa:${c.apiKey}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) {
    let title = ''
    let detail = ''
    try {
      const problem = (await res.json()) as { title?: unknown; detail?: unknown }
      title = typeof problem.title === 'string' ? problem.title : ''
      detail = typeof problem.detail === 'string' ? problem.detail : ''
    } catch {
      // Not JSON: the status alone.
    }
    throw new MailchimpError(res.status, title, what, detail)
  }
  const text = res.status === 204 ? '' : await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const memberPath = (email: string) => `/members/${subscriberHash(email)}`

/** The member's status, first name and tags; null when Mailchimp does not have the address. */
export async function getMember(c: MailchimpConfig, email: string): Promise<MailchimpMember | null> {
  try {
    const m = await call<{ status?: string; merge_fields?: Record<string, unknown>; tags?: Array<{ name?: string }> }>(
      c,
      'member read',
      'GET',
      `${memberPath(email)}?fields=status,merge_fields,tags`
    )
    const firstName = typeof m.merge_fields?.FNAME === 'string' ? m.merge_fields.FNAME.trim() : ''
    return {
      status: String(m.status ?? ''),
      firstName: firstName || null,
      tags: (m.tags ?? []).map((t) => String(t.name ?? '')).filter(Boolean),
    }
  } catch (e) {
    if (isNotMember(e)) return null
    throw e
  }
}

/**
 * Adds the address as subscribed, or updates the first name of the member
 * already there; an existing member's status is never changed (no `status`
 * is sent, only `status_if_new`). Email and first name only. Then the tags,
 * when there are any.
 */
export async function upsertMember(
  c: MailchimpConfig,
  m: { email: string; firstName: string | null; tags: string[] }
): Promise<void> {
  const firstName = (m.firstName ?? '').trim()
  await call(c, 'member write', 'PUT', `${memberPath(m.email)}?skip_merge_validation=true`, {
    email_address: m.email.trim().toLowerCase(),
    status_if_new: 'subscribed',
    ...(firstName ? { merge_fields: { FNAME: firstName } } : {}),
  })
  if (m.tags.length > 0) await setTags(c, m.email, m.tags.map((name) => ({ name, status: 'active' as const })))
}

/** Throws a MailchimpError on a member Mailchimp does not have (see isNotMember). */
export async function setTags(
  c: MailchimpConfig,
  email: string,
  tags: Array<{ name: string; status: 'active' | 'inactive' }>
): Promise<void> {
  await call(c, 'tags', 'POST', `${memberPath(email)}/tags`, { tags })
}

/** A member Mailchimp does not have is fine: there is nobody to unsubscribe. */
export async function unsubscribeMember(c: MailchimpConfig, email: string): Promise<void> {
  try {
    await call(c, 'unsubscribe', 'PATCH', memberPath(email), { status: 'unsubscribed' })
  } catch (e) {
    if (!isNotMember(e)) throw e
  }
}

/** "2026-12-11T07:00:00+00:00": the form Mailchimp's documentation shows. */
const mailchimpTime = (iso: string) => new Date(iso).toISOString().replace(/\.\d{3}Z$/, '+00:00')

/** A member as changedMembers reads it. */
export interface ChangedMember {
  email: string
  status: string
  /** Moves with any change to the record, a tag or a name included. */
  changedAt: string
  /** When the member opted in (timestamp_opt, else timestamp_signup); null when Mailchimp has neither (an import). */
  optedInAt: string | null
  /** Mailchimp's sign-up form recorded the person's IP (ip_opt or ip_signup); an import or a hand-add has none. */
  formSignUp: boolean
}

/**
 * The members of one status whose record changed after `sinceIso`, oldest
 * change first, 1000 a page. Each page moves on by the members received,
 * until a page comes back empty or the total is reached.
 */
export async function changedMembers(
  c: MailchimpConfig,
  q: { sinceIso: string; status: 'subscribed' | 'unsubscribed' | 'cleaned' }
): Promise<ChangedMember[]> {
  type Row = {
    email_address?: string
    status?: string
    last_changed?: string
    timestamp_opt?: string
    timestamp_signup?: string
    ip_opt?: string
    ip_signup?: string
  }
  const out: ChangedMember[] = []
  for (let offset = 0; ; ) {
    const params = new URLSearchParams({
      status: q.status,
      since_last_changed: mailchimpTime(q.sinceIso),
      count: String(PAGE),
      offset: String(offset),
      sort_field: 'last_changed',
      sort_dir: 'ASC',
      fields: [
        'total_items',
        ...['email_address', 'status', 'last_changed', 'timestamp_opt', 'timestamp_signup', 'ip_opt', 'ip_signup'].map(
          (f) => `members.${f}`
        ),
      ].join(','),
    })
    const page = await call<{ members?: Row[]; total_items?: number }>(c, `${q.status} members`, 'GET', `/members?${params}`)
    const members = page.members ?? []
    for (const m of members) {
      out.push({
        email: String(m.email_address ?? ''),
        status: String(m.status ?? ''),
        changedAt: String(m.last_changed ?? ''),
        optedInAt: m.timestamp_opt || m.timestamp_signup || null,
        formSignUp: !!(m.ip_opt?.trim() || m.ip_signup?.trim()),
      })
    }
    offset += members.length
    if (members.length === 0 || (typeof page.total_items === 'number' && offset >= page.total_items)) return out
  }
}
