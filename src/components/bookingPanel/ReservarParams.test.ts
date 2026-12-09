import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The words of the WhatsApp button: "Reservar por WhatsApp" where the visitor
// books, "Escríbenos por WhatsApp" on the reschedule gate's refusals and
// failures, where they write to change an appointment.

const messages: Record<string, string> = { bookAction: 'Reservar por WhatsApp' }
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => messages[key] ?? key }))

import { ChangeOnWhatsApp } from './ReservarParams'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'

describe('the WhatsApp button of the reschedule gate', () => {
  it('says "Escríbenos por WhatsApp", never "Reservar", and asks to change the appointment', () => {
    const out = renderToStaticMarkup(createElement(ChangeOnWhatsApp, { en: false, cta: 'reschedule_refused' }))
    expect(out).toContain('Escríbenos por WhatsApp')
    expect(out).not.toContain('Reservar')
    expect(decodeURIComponent(out)).toContain('Hola, quiero cambiar mi cita.')
  })

  it('in English: "Message us on WhatsApp"', () => {
    const out = renderToStaticMarkup(createElement(ChangeOnWhatsApp, { en: true, cta: 'reschedule_error' }))
    expect(out).toContain('Message us on WhatsApp')
    expect(decodeURIComponent(out)).toContain('Hi, I would like to change my appointment.')
  })
})

describe('WhatsAppBookingLink', () => {
  it('keeps "Reservar por WhatsApp" where nothing else is said (booking)', () => {
    expect(renderToStaticMarkup(createElement(WhatsAppBookingLink, { cta: 'x' }))).toContain('Reservar por WhatsApp')
    expect(renderToStaticMarkup(createElement(WhatsAppBookingLink, { cta: 'x', variant: 'link' }))).toContain(
      'Reservar por WhatsApp',
    )
  })

  it('shows the words it is given, as a button or a link', () => {
    for (const variant of ['button', 'link'] as const) {
      const out = renderToStaticMarkup(createElement(WhatsAppBookingLink, { cta: 'x', variant, label: 'Escríbenos por WhatsApp' }))
      expect(out).toContain('Escríbenos por WhatsApp')
      expect(out).not.toContain('Reservar por WhatsApp')
    }
  })
})
