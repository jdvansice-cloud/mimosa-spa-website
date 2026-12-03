import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/** `next` when it is a page of this site; `fallback` for anything else. */
function pageOfThisSite(next: string | null, fallback: string, origin: string): string {
  if (!next?.startsWith('/')) return fallback
  try {
    const url = new URL(next, origin)
    return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : fallback
  } catch {
    return fallback
  }
}

/**
 * The page a Supabase sign-in link comes back to: exchanges the link's `code`
 * for a session and sends the user on to `next` (a page of this site) or to
 * the portal.
 *
 * It links no Mindbody client. A `clientId` in the URL is not read: whoever
 * opens the link writes that URL. The portal links a client only on proof
 * (lib/portal/clientLink.ts).
 */
export async function finishSignInLink(
  request: Request,
  pages: { portal: string; login: string }
): Promise<NextResponse> {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')

  if (code) {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error && data.user) {
      const page = pageOfThisSite(searchParams.get('next'), pages.portal, origin)
      const forwardedHost = request.headers.get('x-forwarded-host')
      const site = process.env.NODE_ENV !== 'development' && forwardedHost ? `https://${forwardedHost}` : origin
      return NextResponse.redirect(`${site}${page}`)
    }
    console.error('Portal sign-in link: the code was not accepted:', error?.message ?? 'no user')
  }

  return NextResponse.redirect(
    `${origin}${pages.login}?error=${encodeURIComponent('Error al verificar el enlace. Por favor intenta de nuevo.')}`
  )
}
