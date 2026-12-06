import { NextRequest } from 'next/server'
import { linkSignedInUser } from '@/lib/portal/clientLink'

/**
 * POST /api/portal/auth/link-account
 * Links the signed-in user to a Mindbody client, called by the pages after an
 * email code is accepted. The client must carry the email the user signed in
 * with: see lib/portal/clientLink.ts. (A WhatsApp code is linked by
 * /api/portal/auth/verify-otp itself.)
 *
 * Body: { clientId }
 * Returns: { success: true, clientId, clientName }
 */
export async function POST(request: NextRequest) {
  return linkSignedInUser(request)
}
