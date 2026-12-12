import { describe, it, expect } from 'vitest'
import { isPlaceholderEmail } from './placeholders'

describe('isPlaceholderEmail', () => {
  it('flags placeholder addresses', () => {
    for (const e of ['editar.correo@hotmail.com', 'editarcorreo@gmail.com', 'editar.correo2@hotmail.com', 'noemail@gmail.com', 'sin.correo@hotmail.com', 'sincorreo@x.com', 'No.Email@Gmail.com'])
      expect(isPlaceholderEmail(e)).toBe(true)
  })
  it('leaves real addresses alone', () => {
    for (const e of ['ana@gmail.com', 'editorial@revista.com', 'correo.ana@gmail.com'])
      expect(isPlaceholderEmail(e)).toBe(false)
  })
})
