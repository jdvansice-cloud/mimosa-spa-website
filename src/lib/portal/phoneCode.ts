import { randomInt, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Wrong tries a code survives: the fifth one kills it and every other live code of the phone, and a new code has to be asked for. */
const MAX_TRIES = 5

export type PhoneCodeCheck =
  | { ok: true }
  /**
   * `none`: the phone has no live code (never sent, expired, used or killed).
   * `wrong`: not the code; it can be tried again.
   * `locked`: too many wrong tries; the code is dead.
   * `busy`: another request for the same phone was being checked; nothing was compared.
   */
  | { ok: false; reason: 'none' | 'wrong' | 'locked' | 'busy' }

/** The six digits sent to a phone by WhatsApp, from the system's random source. */
export function newPhoneCode(): string {
  return randomInt(100000, 1000000).toString()
}

function sameCode(sent: string, typed: string): boolean {
  const a = Buffer.from(sent)
  const b = Buffer.from(typed)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Whether `code` is the newest live code sent to `phone` (table
 * `phone_verifications`, column `attempts` from migration
 * 20261203_phone_code_attempts.sql). The right code is spent by this call.
 *
 * Every call is counted against the code BEFORE the code is looked at, with an
 * update that only goes through if nobody else counted in between. So guesses
 * sent at the same moment cannot all be compared first and counted after:
 * a code gets five tries, however they arrive.
 *
 * Throws when the database does not answer.
 */
export async function checkPhoneCode(db: SupabaseClient, phone: string, code: string): Promise<PhoneCodeCheck> {
  const now = new Date().toISOString()
  const codes = () => db.from('phone_verifications')
  // Every live code of the phone, not only the one that was tried: codes asked
  // for at the same moment can all be live, and each in turn would give five
  // more tries.
  const killAll = async () => {
    const { error } = await codes().update({ used: true }).eq('phone', phone).eq('used', false)
    if (error) throw new Error(error.message)
  }

  const { data: live, error: readError } = await codes()
    .select('id, otp_code, attempts')
    .eq('phone', phone)
    .eq('used', false)
    .not('otp_code', 'is', null)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; otp_code: string; attempts: number }>()
  if (readError) throw new Error(readError.message)
  if (!live) return { ok: false, reason: 'none' }

  if (live.attempts >= MAX_TRIES) {
    await killAll()
    return { ok: false, reason: 'locked' }
  }

  const { data: counted, error: countError } = await codes()
    .update({ attempts: live.attempts + 1 })
    .eq('id', live.id)
    .eq('attempts', live.attempts)
    .eq('used', false)
    .select('id')
  if (countError) throw new Error(countError.message)
  if (!counted?.length) return { ok: false, reason: 'busy' }

  if (!sameCode(live.otp_code, code)) {
    if (live.attempts + 1 < MAX_TRIES) return { ok: false, reason: 'wrong' }
    await killAll()
    return { ok: false, reason: 'locked' }
  }

  const { data: spent, error: spendError } = await codes()
    .update({ used: true, verified_at: now })
    .eq('id', live.id)
    .eq('used', false)
    .select('id')
  if (spendError) throw new Error(spendError.message)
  return spent?.length ? { ok: true } : { ok: false, reason: 'none' }
}
