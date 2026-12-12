import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sessionClientId } from '@/lib/portal/ownClient'
import { getClientWithCustomFields } from '@/lib/booking/mindbody'
import { CONSENT_WORDING, latestConsent, normalizeEmail, recordConsent } from '@/lib/mailer/consent'
import { isPlaceholderEmail } from '@/lib/mailer/placeholders'
import type { ConsentSource, ConsentStatus } from '@/lib/mailer/types'

// A signed-in client's answer to offer emails (MarketingOptIn): GET reads it,
// POST gives it. The address is always the one Mindbody has for the client the
// session is linked to, never one the browser sends; the browser names only
// the answer, where it was given and the language of the words it showed,
// which are stored with the answer exactly as shown.
//
// The component renders nothing on any answer but 200 and 409, so the pages
// work as before when the table is not there yet. Logs name the client by id,
// never by address.

/** The only places a client answers in the browser; the other sources are the server's own. */
const BROWSER_SOURCES: readonly ConsentSource[] = ['signin', 'portal', 'desk_qr']
const STATUSES: readonly ConsentStatus[] = ['yes', 'no']
type Locale = keyof typeof CONSENT_WORDING

const reply = (body: object, status = 200) => NextResponse.json(body, { status })
const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

/** The client's address as Mindbody has it, normalized; null when there is none to send offers to. */
async function usableEmail(clientId: number): Promise<string | null> {
  const client = await getClientWithCustomFields(String(clientId))
  const email = normalizeEmail(client?.Email)
  return email && !isPlaceholderEmail(email) ? email : null
}

function failed(step: string, clientId: number | null, err: unknown) {
  const why = err instanceof Error ? err.message.replace(/\S+@\S+/g, '[email]') : 'unknown'
  console.error(`[mailer] consent: could not ${step} for client ${clientId ?? 'unknown'}: ${why}`)
  return reply({ error: 'server' }, 500)
}

export async function GET() {
  let clientId: number | null = null
  let step = 'read the session'
  try {
    clientId = await sessionClientId()
    if (!clientId) return reply({ error: 'not_signed_in' }, 401)

    step = 'read the Mindbody address'
    const email = await usableEmail(clientId)
    if (!email) return reply({ error: 'no_email' }, 409)

    step = 'read the answer'
    const latest = await latestConsent(db(), [email])
    return reply({ status: latest.get(email) ?? null })
  } catch (err) {
    return failed(step, clientId, err)
  }
}

export async function POST(request: NextRequest) {
  let clientId: number | null = null
  let step = 'read the session'
  try {
    clientId = await sessionClientId()
    if (!clientId) return reply({ error: 'not_signed_in' }, 401)

    // Checked before Mindbody, whose calls are metered.
    const body: unknown = await request.json().catch(() => null)
    const { status, source, locale } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
    if (
      !STATUSES.includes(status as ConsentStatus) ||
      !BROWSER_SOURCES.includes(source as ConsentSource) ||
      (locale !== 'es' && locale !== 'en')
    ) {
      return reply({ error: 'bad_request' }, 400)
    }

    step = 'read the Mindbody address'
    const email = await usableEmail(clientId)
    if (!email) return reply({ error: 'no_email' }, 409)

    step = 'save the answer'
    await recordConsent(db(), {
      email,
      clientId: String(clientId),
      status: status as ConsentStatus,
      source: source as ConsentSource,
      wording: CONSENT_WORDING[locale as Locale],
    })
    return reply({ status })
  } catch (err) {
    return failed(step, clientId, err)
  }
}
