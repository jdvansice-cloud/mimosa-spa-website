import type { SupabaseClient } from '@supabase/supabase-js'
import type { FlowSettings, MailerFlow, OfferSettings } from './types'

// The mailer's settings in mailer_settings: one row per flow ('birthday',
// 'second_visit', 'winback') and one 'global' row. A missing row, or a missing
// field in a stored row, reads as the migration's seed (20261212_mailer.sql):
// every flow off, nothing paused.

export interface MailerGlobal {
  paused: boolean
  pausedReason: string | null
  /** YYYY-MM-DD: the win-back catch-up runs while today is on or before it. */
  winbackCatchupUntil: string | null
  mailchimpSyncedAt: string | null
  /** When the owner last resumed sending (ISO time): the safety counts start no earlier. */
  resumedAt: string | null
}

export interface MailerSettings {
  flows: Record<MailerFlow, FlowSettings>
  global: MailerGlobal
}

export const MAILER_FLOWS: readonly MailerFlow[] = ['birthday', 'second_visit', 'winback']

const SEED_OFFER: OfferSettings = { offerName: '', shortText: '', validDays: 30, weekdays: [1, 2, 3, 4], serviceId: null }
const SEED_GLOBAL: MailerGlobal = {
  paused: false,
  pausedReason: null,
  winbackCatchupUntil: null,
  mailchimpSyncedAt: null,
  resumedAt: null,
}

type Stored = Record<string, unknown>
const isObject = (v: unknown): v is Stored => typeof v === 'object' && v !== null && !Array.isArray(v)

function readFlow(flow: MailerFlow, value: unknown): FlowSettings {
  const v = isObject(value) ? value : {}
  const offer = isObject(v.offer) ? v.offer : {}
  return {
    flow,
    enabled: v.enabled === true,
    offer: { ...SEED_OFFER, weekdays: [...SEED_OFFER.weekdays], ...(offer as Partial<OfferSettings>) },
  }
}

function readGlobal(value: unknown): MailerGlobal {
  return { ...SEED_GLOBAL, ...((isObject(value) ? value : {}) as Partial<MailerGlobal>) }
}

/** Throws when the table cannot be read: a failed read must never pass for "every flow off". */
export async function readMailerSettings(db: SupabaseClient): Promise<MailerSettings> {
  const { data, error } = await db.from('mailer_settings').select('key, value')
  if (error) throw new Error(`readMailerSettings: ${error.message}`)
  const byKey = new Map(((data ?? []) as Array<{ key: string; value: unknown }>).map((r) => [r.key, r.value]))
  const flows = Object.fromEntries(MAILER_FLOWS.map((f) => [f, readFlow(f, byKey.get(f))])) as Record<MailerFlow, FlowSettings>
  return { flows, global: readGlobal(byKey.get('global')) }
}

export async function writeFlowSettings(db: SupabaseClient, s: FlowSettings): Promise<void> {
  const { error } = await db
    .from('mailer_settings')
    .upsert({ key: s.flow, value: { enabled: s.enabled, offer: s.offer }, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(`writeFlowSettings: ${error.message}`)
}

/** Merges the patch into the stored global row (fields not in the patch are kept). */
export async function writeGlobal(db: SupabaseClient, patch: Partial<MailerGlobal>): Promise<void> {
  const { data, error: readError } = await db.from('mailer_settings').select('value').eq('key', 'global').maybeSingle()
  if (readError) throw new Error(`writeGlobal: ${readError.message}`)
  const value: MailerGlobal = { ...readGlobal(data?.value), ...patch }
  const { error } = await db
    .from('mailer_settings')
    .upsert({ key: 'global', value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(`writeGlobal: ${error.message}`)
}
