import crypto from 'crypto'

// Verifies a Svix-signed webhook (Resend uses Svix). The secret is
// `whsec_<base64>`; the key is the decoded part. Never throws: anything odd is
// simply "not valid".

const TOLERANCE_SECONDS = 300

export function verifySvixSignature(i: {
  id: string
  timestamp: string
  signatureHeader: string
  body: string
  secret: string
  nowSeconds: number
}): boolean {
  try {
    if (!i.secret.startsWith('whsec_') || !i.id || !i.signatureHeader) return false
    const ts = Number(i.timestamp)
    if (!Number.isFinite(ts) || Math.abs(i.nowSeconds - ts) > TOLERANCE_SECONDS) return false
    const key = Buffer.from(i.secret.slice('whsec_'.length), 'base64')
    if (key.length === 0) return false
    const expected = crypto.createHmac('sha256', key).update(`${i.id}.${i.timestamp}.${i.body}`).digest()
    for (const entry of i.signatureHeader.split(' ')) {
      const [version, sig] = entry.split(',')
      if (version !== 'v1' || !sig) continue
      const given = Buffer.from(sig, 'base64')
      if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return true
    }
    return false
  } catch {
    return false
  }
}
