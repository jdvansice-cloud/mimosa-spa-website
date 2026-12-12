import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { recordConsent } from '@/lib/mailer/consent'
import { verifySvixSignature } from '@/lib/mailer/svix'

// Resend's signed webhook: a permanent bounce or a spam complaint is an
// immediate "no"; delivery, open, click and bounce events are kept for the
// admin's numbers and the safety pause. Never logs an address. A click's
// link is never kept: Resend sends events for every email of the account,
// and a gift card or booking email's link can be a bearer link. Nothing
// reads it (the numbers count clicks, not links).

const EVENT_TYPES = ['delivered', 'opened', 'clicked', 'bounced', 'complained'] as const

interface Payload {
  type?: string
  created_at?: string
  data?: {
    email_id?: string
    to?: string[]
    bounce?: { type?: string }
  }
}

export async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  const raw = await request.text()
  const valid =
    !!secret &&
    verifySvixSignature({
      id: request.headers.get('svix-id') ?? '',
      timestamp: request.headers.get('svix-timestamp') ?? '',
      signatureHeader: request.headers.get('svix-signature') ?? '',
      body: raw,
      secret,
      nowSeconds: Math.floor(Date.now() / 1000),
    })
  if (!valid) return NextResponse.json({ ok: false }, { status: 401 })

  let payload: Payload
  try {
    payload = JSON.parse(raw) as Payload
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  const type = typeof payload.type === 'string' ? payload.type.replace(/^email\./, '') : ''
  const resendId = payload.data?.email_id
  if (!(EVENT_TYPES as readonly string[]).includes(type) || !payload.type?.startsWith('email.') || !resendId) {
    return NextResponse.json({ ok: true })
  }

  try {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const at = payload.created_at && !Number.isNaN(Date.parse(payload.created_at)) ? payload.created_at : new Date().toISOString()

    const { error } = await db
      .from('email_events')
      .upsert(
        { resend_id: resendId, type, at },
        { onConflict: 'resend_id,type,at', ignoreDuplicates: true }
      )
    if (error) throw new Error(error.message)

    const source = type === 'complained' ? 'complaint' : type === 'bounced' && payload.data?.bounce?.type === 'Permanent' ? 'bounce' : null
    if (source) {
      for (const to of payload.data?.to ?? []) {
        try {
          await recordConsent(db, { email: to, clientId: null, status: 'no', source })
        } catch (e) {
          // An unusable address is not worth a retry; a database failure is.
          if (e instanceof Error && e.message.includes('not a usable')) continue
          throw e
        }
      }
    }
    return NextResponse.json({ ok: true })
  } catch {
    console.error(`[mailer] resend webhook: could not save ${type} for ${resendId}`)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
