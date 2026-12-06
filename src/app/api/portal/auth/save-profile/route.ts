import { NextRequest } from 'next/server'
import { linkSignedInUser } from '@/lib/portal/clientLink'

/**
 * POST /api/portal/auth/save-profile
 * The same checked link as /api/portal/auth/link-account, kept for browsers
 * still running a page that calls both. The pages now call link-account only.
 */
export async function POST(request: NextRequest) {
  return linkSignedInUser(request)
}
