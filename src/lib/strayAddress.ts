// About twice a day something asks the site for /es/null (or /en/null, or
// /null): the word a program writes when it builds an address from a value it
// does not have. No page of the site holds that address, and visits with a real
// browser did not ask for it (8 Dec 2026). The log keeps only the path of a
// request, so it cannot say who asks. This line can: what kind of request it
// is (a picture, a page, a link the site pre-loads), from which page, and with
// which program. Once the log has named the cause, this file can go.
//
// Nothing here names a person: of the page it came from only the site and the
// name of the page are kept (never what follows the question mark, never the
// code a gift or appointment page is opened with).

interface AskedFor {
  nextUrl: { pathname: string }
  headers: Headers
}

const NO_VALUE = new Set(['null', 'undefined'])
const LANGUAGES = new Set(['es', 'en'])

/** The site and the page name of the address a request came from. */
function cameFrom(referer: string | null): string {
  if (!referer) return '?'
  let url: URL
  try {
    url = new URL(referer)
  } catch {
    return '?'
  }
  const parts = url.pathname.split('/').filter(Boolean)
  // "/es/reservar" is a page name; what comes after it, or after the first
  // part of an address with no language ("/gift/<code>"), can be a private code.
  const kept = LANGUAGES.has(parts[0]) ? 2 : 1
  const page = parts.slice(0, kept).join('/')
  return `${url.host}/${page}${parts.length > kept ? '/…' : ''}`
}

/**
 * The log line for a request whose address ends in "null" or "undefined", or
 * null for any other request.
 */
export function strayAddressNote(request: AskedFor): string | null {
  const { pathname } = request.nextUrl
  const last = pathname.split('/').filter(Boolean).pop()
  if (!last || !NO_VALUE.has(last)) return null

  const h = request.headers
  const said = (name: string, most = 40) => h.get(name)?.slice(0, most) || '?'
  const router = h.has('rsc') ? (h.has('next-router-prefetch') ? 'pre-load' : 'page') : 'no'

  return (
    `Stray address ${pathname}: asked as ${said('sec-fetch-dest')} ` +
    `(${said('sec-fetch-mode')}, ${said('sec-fetch-site')}); router ${router}; ` +
    `accept ${said('accept')}; from ${cameFrom(h.get('referer'))}; by ${said('user-agent', 160)}`
  )
}
