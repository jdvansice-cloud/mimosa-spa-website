import { describe, it, expect } from 'vitest'
import { recipientGiftEmail } from './giftcard'

const base = {
  recipientName: 'Gaby Cambefort',
  buyerName: 'Juan David Vansice',
  amountLabel: '$100',
  itemName: 'Gift Card $100',
  giftUrl: 'https://www.mimosaretreat.com/gift/abc12345',
}

describe('recipient gift email picture', () => {
  it('shows the picture, linked to the gift page, with an escaped alt', () => {
    const { html } = recipientGiftEmail({
      ...base,
      locale: 'es',
      message: null,
      pictureUrl: `${base.giftUrl}/imagen`,
      pictureAlt: 'Gift card para <Gaby> & "Co"',
    })
    expect(html).toContain(
      `<a href="${base.giftUrl}"><img src="${base.giftUrl}/imagen" alt="Gift card para &lt;Gaby&gt; &amp; &quot;Co&quot;" width="488" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:8px" /></a>`
    )
    expect(html).toContain('Ver mi gift card')
  })

  it('centres the picture in a padded wrapper so it does not sit against the card edge', () => {
    const { html } = recipientGiftEmail({ ...base, locale: 'es', pictureUrl: `${base.giftUrl}/imagen`, pictureAlt: 'x' })
    expect(html).toMatch(/<div style="padding:16px 16px 0;text-align:center"><a href="[^"]+"><img [^>]+\/><\/a><\/div>/)
  })

  it('opens the content with the picture, ahead of the rest', () => {
    const { html } = recipientGiftEmail({ ...base, locale: 'en', pictureUrl: `${base.giftUrl}/imagen`, pictureAlt: 'x' })
    expect(html.indexOf('<img')).toBeLessThan(html.indexOf('A gift for'))
  })

  it('adds no picture when none is given', () => {
    expect(recipientGiftEmail({ ...base, locale: 'es' }).html).not.toContain('<img')
    expect(recipientGiftEmail({ ...base, locale: 'es', pictureUrl: null }).html).not.toContain('<img')
  })
})
