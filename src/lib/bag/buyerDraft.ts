// Buyer details typed on /checkout, kept for this tab only so they survive the
// trip to Tilopay and back (a declined card returns to the form through
// "Intentar de nuevo"). sessionStorage: gone when the tab closes, and cleared
// by the gracias page once the order is paid.

export const BUYER_DRAFT_KEY = 'mimosa-buyer'

export interface BuyerDraft {
  name: string
  email: string
  phone: string
  marketingOptIn: boolean
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function storage(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null // storage blocked (private mode, embedded webview)
  }
}

/** Parse a stored draft; anything malformed or oversized is dropped field by field. */
export function parseBuyerDraft(raw: string | null | undefined): BuyerDraft | null {
  if (!raw) return null
  let d: unknown
  try {
    d = JSON.parse(raw)
  } catch {
    return null
  }
  if (!d || typeof d !== 'object') return null
  const o = d as Record<string, unknown>
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
  const draft: BuyerDraft = {
    name: str(o.name, 120),
    email: str(o.email, 160),
    phone: str(o.phone, 20).replace(/\D/g, ''),
    marketingOptIn: o.marketingOptIn === true,
  }
  return draft.name || draft.email || draft.phone || draft.marketingOptIn ? draft : null
}

export function readBuyerDraft(s: StorageLike | null = storage()): BuyerDraft | null {
  try {
    return parseBuyerDraft(s?.getItem(BUYER_DRAFT_KEY))
  } catch {
    return null
  }
}

export function writeBuyerDraft(draft: BuyerDraft, s: StorageLike | null = storage()): void {
  try {
    s?.setItem(BUYER_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // storage full or blocked — the form still works, it just won't be restored
  }
}

export function clearBuyerDraft(s: StorageLike | null = storage()): void {
  try {
    s?.removeItem(BUYER_DRAFT_KEY)
  } catch {
    // nothing to clear
  }
}
