import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ScreenHeading } from './SignIn'

// The first screen's heading: checkout adds a line under it, the panel does not.

const html = (props: { id: string; title: string; subtitle?: string }) => renderToStaticMarkup(createElement(ScreenHeading, props))

describe('ScreenHeading', () => {
  it('shows the line the host gives under the heading', () => {
    const out = html({
      id: 's1',
      title: 'Confirma que eres tú',
      subtitle: 'Te enviamos un código por WhatsApp para dejar la cita a tu nombre.',
    })
    expect(out).toContain('<h2 id="s1-heading" tabindex="-1"')
    expect(out).toContain('>Confirma que eres tú</h2>')
    expect(out).toContain('<p class="mt-1 text-sm text-warm-gray">Te enviamos un código por WhatsApp para dejar la cita a tu nombre.</p>')
  })

  it('without a line it is the heading alone, as the panel has it', () => {
    const out = html({ id: 's1', title: 'Confirma que eres tú' })
    expect(out).toMatch(/^<h2 id="s1-heading" tabindex="-1" class="[^"]+">Confirma que eres tú<\/h2>$/)
    expect(html({ id: 's1', title: 'Confirma que eres tú', subtitle: '' })).toBe(out)
  })
})
