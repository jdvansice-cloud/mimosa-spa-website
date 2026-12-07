// Which computer's QZ Tray this browser prints through.
//
// Default: the QZ Tray on this same computer. A second computer with no
// printer of its own (a PC beside the front-desk Mac, say) can instead send
// its labels to the QZ Tray on the computer that has the printer; QZ calls
// that computer a "print server" (https://qz.io/docs/print-server).
//
// The address is deliberately limited to what Chrome 147+ lets an https page
// reach over a plain ws:// socket once the user grants the "local network"
// permission: a private IP literal or a `.local` name
// (https://developer.chrome.com/blog/local-network-access). Anything else
// would be blocked as mixed content, and the secure alternative needs QZ's
// certificate regenerated for that host and its root CA installed on every
// client (https://qz.io/docs/lna, "Insecure Pages").
//
// Pure functions plus two tiny localStorage helpers, so the rules are unit
// tested without a browser.

export const PRINT_HOST_STORAGE_KEY = 'qz-print-host-v1'

export type PrintHostResult = { ok: true; host: string } | { ok: false; error: string }

const HELP =
  'Escribe la dirección IP de la computadora que tiene la impresora (por ejemplo 192.168.1.20) o su nombre de red terminado en .local.'

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

function parseIPv4(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const octets = parts.map(p => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return octets.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null
}

/** RFC 1918 private ranges plus link-local: what Chrome treats as "local network". */
function isLocalNetwork([a, b]: number[]): boolean {
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
}

/**
 * Clean up what staff typed and check the browser will accept it.
 * Tolerates a pasted scheme, port or path ("ws://192.168.1.20:8182/"), and
 * turns a bare computer name into its `.local` form.
 */
export function parsePrintHost(input: string): PrintHostResult {
  let text = (input ?? '').trim().toLowerCase()
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '') // scheme
  text = text.split(/[/?#]/)[0] // path
  text = text.replace(/:\d+$/, '') // port
  text = text.replace(/\.$/, '') // trailing dot
  if (!text) return { ok: false, error: HELP }

  if (text === 'localhost' || text === 'localhost.qz.io') {
    return { ok: false, error: 'Esa es esta misma computadora. Elige «En esta computadora».' }
  }

  // Digits and dots only: it is meant as an IP address, never as a name.
  if (/^[\d.]+$/.test(text)) {
    const ip = parseIPv4(text)
    if (!ip) return { ok: false, error: `«${text}» no es una dirección IP completa. ${HELP}` }
    if (ip[0] === 127) {
      return { ok: false, error: 'Esa es esta misma computadora. Elige «En esta computadora».' }
    }
    if (!isLocalNetwork(ip)) {
      return {
        ok: false,
        error: `${ip.join('.')} no es una dirección de la red del spa. Las de la red local empiezan con 192.168., 10. o 172.16–31.`,
      }
    }
    return { ok: true, host: ip.join('.') }
  }

  const labels = text.split('.')
  if (!labels.every(l => LABEL.test(l))) return { ok: false, error: `«${text}» no es un nombre de computadora válido. ${HELP}` }
  // "recepcion-imac" → "recepcion-imac.local" (what macOS shows as the local hostname).
  if (labels.length === 1) return { ok: true, host: `${text}.local` }
  if (labels[labels.length - 1] !== 'local') {
    return { ok: false, error: `El navegador solo permite una dirección IP de la red local o un nombre terminado en .local. ${HELP}` }
  }
  return { ok: true, host: text }
}

/** '' = print with the QZ Tray on this computer. */
export function getPrintHost(): string {
  try {
    const saved = localStorage.getItem(PRINT_HOST_STORAGE_KEY)
    if (!saved) return ''
    const parsed = parsePrintHost(saved)
    return parsed.ok ? parsed.host : ''
  } catch {
    return ''
  }
}

/** Pass '' to go back to this computer's own QZ Tray. */
export function savePrintHost(host: string): void {
  try {
    if (host) localStorage.setItem(PRINT_HOST_STORAGE_KEY, host)
    else localStorage.removeItem(PRINT_HOST_STORAGE_KEY)
  } catch {
    // localStorage unavailable: the choice just won't be remembered
  }
}
