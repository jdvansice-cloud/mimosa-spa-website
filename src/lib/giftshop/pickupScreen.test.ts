import { describe, it, expect } from 'vitest'
import {
  BUTTON_LABEL,
  PICKUP_FILTERS,
  PICKUP_STATE_VIEW,
  deliveredToValue,
  pickupCardTreatments,
  pickupActionMessage,
  pickupListUrl,
  pickupRowView,
  type PickupScreenRow,
} from './pickupScreen'

const NONE = { ready: false, delivered: false, undo: false, resend_notice: false, print_options: false }

const row = (over: Partial<PickupScreenRow> = {}): PickupScreenRow => ({
  state: 'por_preparar',
  refunded: false,
  stale: false,
  notice_not_sent: false,
  may: { ...NONE },
  ...over,
})

describe('PICKUP_STATE_VIEW', () => {
  it('names the three states with a colour each', () => {
    expect(PICKUP_STATE_VIEW).toEqual({
      por_preparar: { label: 'Por preparar', tone: 'amber' },
      lista: { label: 'Lista', tone: 'green' },
      entregada: { label: 'Entregada', tone: 'gray' },
    })
  })
})

describe('pickupRowView', () => {
  it('shows exactly the buttons the server allows, in a fixed order', () => {
    const v = pickupRowView(row({ may: { ...NONE, ready: true, print_options: true } }), true)
    expect(v.buttons).toEqual(['print', 'ready'])
    expect(v.buttons.map((b) => BUTTON_LABEL[b])).toEqual(['Imprimir etiqueta', 'Marcar lista'])

    const all = pickupRowView(row({ may: { ready: true, delivered: true, undo: true, resend_notice: true, print_options: true } }), false)
    expect(all.buttons).toEqual(['print', 'ready', 'delivered', 'resend_notice', 'undo'])

    expect(pickupRowView(row(), true).buttons).toEqual([])
  })

  it('labels every button in Spanish, as infinitives', () => {
    expect(BUTTON_LABEL).toEqual({
      print: 'Imprimir etiqueta',
      ready: 'Marcar lista',
      delivered: 'Marcar entregada',
      resend_notice: 'Reenviar aviso',
      undo: 'Deshacer',
    })
  })

  it('gives a desk no button on a refunded purchase, only the note, whatever may says', () => {
    const v = pickupRowView(row({ refunded: true, may: { ...NONE, ready: true, print_options: true } }), true)
    expect(v.buttons).toEqual([])
    expect(v.refundNote).toBe('Con reembolso: consultar a la gerencia')
  })

  it('lets a full admin settle a refunded purchase, with a short note', () => {
    const v = pickupRowView(row({ refunded: true, may: { ...NONE, ready: true } }), false)
    expect(v.buttons).toEqual(['ready'])
    expect(v.refundNote).toBe('Con reembolso')
  })

  it('has no note on a purchase without a refund', () => {
    expect(pickupRowView(row(), true).refundNote).toBeNull()
  })

  it('says "aviso no enviado" on a ready card whose notice did not go', () => {
    expect(pickupRowView(row({ state: 'lista', notice_not_sent: true }), true).noticeNotSent).toBe(true)
    expect(pickupRowView(row({ state: 'entregada', notice_not_sent: true }), true).noticeNotSent).toBe(false)
    expect(pickupRowView(row({ state: 'lista' }), true).noticeNotSent).toBe(false)
  })

  it('highlights a stale card', () => {
    expect(pickupRowView(row({ stale: true }), true).highlight).toBe(true)
    expect(pickupRowView(row(), true).highlight).toBe(false)
  })
})

describe('deliveredToValue', () => {
  it('trims, keeps at most 120 characters, and sends nothing when empty', () => {
    expect(deliveredToValue('  Luis Pérez ')).toBe('Luis Pérez')
    expect(deliveredToValue('x'.repeat(130))).toHaveLength(120)
    expect(deliveredToValue('   ')).toBeUndefined()
  })
})

describe('pickupActionMessage', () => {
  it('tells whether the buyer was told when the card is marked ready', () => {
    expect(pickupActionMessage('ready', true, { ok: true, noticeSent: true })).toEqual({ tone: 'ok', text: 'Marcada lista. Se avisó al comprador por correo.' })
    expect(pickupActionMessage('ready', true, { ok: true, noticeSent: false })).toEqual({
      tone: 'warn',
      text: 'Marcada lista, pero el aviso al comprador no se pudo enviar. Usar "Reenviar aviso".',
    })
    expect(pickupActionMessage('ready', true, { ok: true, noticeSent: false, alreadyNotified: true })).toEqual({
      tone: 'ok',
      text: 'Marcada lista. El comprador ya había sido avisado.',
    })
  })

  it('confirms the other actions', () => {
    expect(pickupActionMessage('delivered', true, { ok: true }).text).toBe('Marcada entregada.')
    expect(pickupActionMessage('undo', true, { ok: true }).text).toBe('Cambio deshecho.')
    expect(pickupActionMessage('resend_notice', true, { ok: true, noticeSent: true }).text).toBe('Aviso reenviado al comprador.')
    expect(pickupActionMessage('resend_notice', true, { ok: true, noticeSent: false })).toEqual({ tone: 'warn', text: 'El aviso no se pudo enviar.' })
  })

  it("shows the server's own message when refused", () => {
    expect(pickupActionMessage('ready', false, { error: 'Esta tarjeta ya cambió de estado: actualizar la lista.' })).toEqual({
      tone: 'error',
      text: 'Esta tarjeta ya cambió de estado: actualizar la lista.',
    })
    expect(pickupActionMessage('delivered', false, null)).toEqual({ tone: 'error', text: 'No se pudo guardar.' })
  })
})

describe('pickupListUrl and the filters', () => {
  it('asks for the chosen state and, for a full admin, the chosen spa', () => {
    expect(pickupListUrl('', '')).toBe('/api/admin/giftcards/pickups')
    expect(pickupListUrl('lista', '')).toBe('/api/admin/giftcards/pickups?state=lista')
    expect(pickupListUrl('todas', 'cfg-sf')).toBe('/api/admin/giftcards/pickups?state=todas&branch=cfg-sf')
  })

  it('offers the states the list answers', () => {
    expect(PICKUP_FILTERS).toEqual([
      { value: '', label: 'Sin entregar' },
      { value: 'por_preparar', label: 'Por preparar' },
      { value: 'lista', label: 'Listas' },
      { value: 'entregada', label: 'Entregadas' },
      { value: 'todas', label: 'Todas' },
    ])
  })
})

describe('pickupCardTreatments', () => {
  it('groups a treatment included more than once, as the issued list does', () => {
    expect(pickupCardTreatments(['Masaje Relajante', 'Masaje Relajante', 'Facial'])).toBe('2× Masaje Relajante · Facial')
  })

  it('is empty for a card without treatments', () => {
    expect(pickupCardTreatments(null)).toBe('')
    expect(pickupCardTreatments([])).toBe('')
  })
})
