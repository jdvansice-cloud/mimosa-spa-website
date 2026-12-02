'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { reloadEvery } from '@/lib/reloadEvery'

/**
 * Mounted on the thank-you page while the server says something is still on
 * its way (gift cards being issued, the receipt not out yet, a read of the
 * order that failed): asks the server for the page again every few seconds,
 * so each card's link appears without the buyer reloading. The server stops
 * rendering it once everything is there, or once it has taken too long to
 * promise "seconds" (see thankYouCards). It also gives up by itself after
 * `forMs`, whatever the server says: a tab left open never asks for ever.
 */
export function RefreshWhilePreparing({ forMs, everyMs = 3000 }: { forMs: number; everyMs?: number }) {
  const router = useRouter()
  useEffect(() => reloadEvery(() => router.refresh(), everyMs, forMs), [router, everyMs, forMs])
  return null
}
