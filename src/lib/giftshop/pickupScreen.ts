import type { PickupAction, PickupState } from '@/lib/giftshop/pickup'
import { formatTreatmentNames } from '@/lib/giftcards/treatments'

/**
 * What the "Por entregar" screen (/admin/giftcards/pickups) shows for a row of
 * GET /api/admin/giftcards/pickups. The buttons come from the row's `may`,
 * computed by the server: nothing here decides who may do what.
 */

export type Tone = 'green' | 'amber' | 'red' | 'gray'

export const PICKUP_STATE_VIEW: Record<PickupState, { label: string; tone: Tone }> = {
  por_preparar: { label: 'Por preparar', tone: 'amber' },
  lista: { label: 'Lista', tone: 'green' },
  entregada: { label: 'Entregada', tone: 'gray' },
}

/** 'print' is the link to the card's print page (the label and its switches). */
export type PickupButton = 'print' | 'ready' | 'delivered' | 'resend_notice' | 'undo'

export const BUTTON_LABEL: Record<PickupButton, string> = {
  print: 'Imprimir etiqueta',
  ready: 'Marcar lista',
  delivered: 'Marcar entregada',
  resend_notice: 'Reenviar aviso',
  undo: 'Deshacer',
}

const ORDER: ReadonlyArray<[PickupButton, PickupAction]> = [
  ['print', 'print_options'],
  ['ready', 'ready'],
  ['delivered', 'delivered'],
  ['resend_notice', 'resend_notice'],
  ['undo', 'undo'],
]

export interface PickupScreenRow {
  state: PickupState
  refunded: boolean
  stale: boolean
  notice_not_sent: boolean
  may: Record<PickupAction, boolean>
}

export interface PickupRowView {
  buttons: PickupButton[]
  /** Shown in place of (desk) or next to (full admin) the buttons. */
  refundNote: string | null
  /** "aviso no enviado" next to the state. */
  noticeNotSent: boolean
  /** Waiting to be prepared for more than 3 days. */
  highlight: boolean
}

export function pickupRowView(row: PickupScreenRow, desk: boolean): PickupRowView {
  const refundedForDesk = desk && row.refunded
  return {
    buttons: refundedForDesk ? [] : ORDER.filter(([, action]) => row.may[action]).map(([button]) => button),
    refundNote: !row.refunded ? null : desk ? 'Con reembolso: consultar a la gerencia' : 'Con reembolso',
    noticeNotSent: row.state === 'lista' && row.notice_not_sent,
    highlight: row.stale,
  }
}

export const DELIVERED_TO_MAX = 120

/** "¿Quién la recoge?": optional; undefined sends nothing. */
export function deliveredToValue(input: string): string | undefined {
  const v = input.trim().slice(0, DELIVERED_TO_MAX)
  return v || undefined
}

export interface ActionMessage {
  tone: 'ok' | 'warn' | 'error'
  text: string
}

/** What to tell the person after a POST to /api/admin/giftcards/pickups/[id]. */
export function pickupActionMessage(
  action: Exclude<PickupAction, 'print_options'>,
  ok: boolean,
  body: { ok?: boolean; error?: string; noticeSent?: boolean; alreadyNotified?: boolean } | null,
): ActionMessage {
  if (!ok) return { tone: 'error', text: body?.error || 'No se pudo guardar.' }
  switch (action) {
    case 'ready':
      if (body?.alreadyNotified) return { tone: 'ok', text: 'Marcada lista. El comprador ya había sido avisado.' }
      return body?.noticeSent
        ? { tone: 'ok', text: 'Marcada lista. Se avisó al comprador por correo.' }
        : { tone: 'warn', text: 'Marcada lista, pero el aviso al comprador no se pudo enviar. Usar "Reenviar aviso".' }
    case 'delivered':
      return { tone: 'ok', text: 'Marcada entregada.' }
    case 'undo':
      return { tone: 'ok', text: 'Cambio deshecho.' }
    case 'resend_notice':
      return body?.noticeSent
        ? { tone: 'ok', text: 'Aviso reenviado al comprador.' }
        : { tone: 'warn', text: 'El aviso no se pudo enviar.' }
  }
}

export type PickupFilter = '' | 'por_preparar' | 'lista' | 'entregada' | 'todas'

export const PICKUP_FILTERS: ReadonlyArray<{ value: PickupFilter; label: string }> = [
  { value: '', label: 'Sin entregar' },
  { value: 'por_preparar', label: 'Por preparar' },
  { value: 'lista', label: 'Listas' },
  { value: 'entregada', label: 'Entregadas' },
  { value: 'todas', label: 'Todas' },
]

/** The list to load; `branch` is only sent by a full admin (a desk is forced to its own spa). */
export function pickupListUrl(state: PickupFilter, branch: string): string {
  const q = new URLSearchParams()
  if (state) q.set('state', state)
  if (branch) q.set('branch', branch)
  const s = q.toString()
  return `/api/admin/giftcards/pickups${s ? `?${s}` : ''}`
}

/** Tells the admin menu to read the "Por entregar" count again (after an action on the screen). */
export const PICKUPS_CHANGED_EVENT = 'admin:pickups-changed'

/** The treatments of a card, grouped as the issued list shows them ("2× Masaje · Facial"). */
export function pickupCardTreatments(names: readonly string[] | null | undefined): string {
  return formatTreatmentNames(names)
}
