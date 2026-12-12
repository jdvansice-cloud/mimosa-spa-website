import { NextRequest, NextResponse } from 'next/server'
import { unsubscribeByToken } from '@/lib/mailer/unsubscribeToken'

// One-click unsubscribe (RFC 8058): Gmail and Yahoo POST here with no session
// and a form body. Safe to repeat: a second "no" is just another row.
export async function POST(request: NextRequest) {
  try {
    const result = await unsubscribeByToken(request.nextUrl.searchParams.get('t'))
    if (result === 'invalid') return NextResponse.json({ ok: false }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch {
    console.error('[mailer] unsubscribe: could not save')
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}

// A person (or a mail app) opening the List-Unsubscribe link: sent on to the
// "Darme de baja" page with the same token, which records the "no" on view
// and says so. Nothing is written here.
export function GET(request: NextRequest) {
  const to = new URL('/es/baja', request.nextUrl.origin)
  const t = request.nextUrl.searchParams.get('t')
  if (t) to.searchParams.set('t', t)
  return NextResponse.redirect(to, 303)
}
