import { describe, expect, it } from 'vitest'
import { parsePrintHost } from './printHost'

const host = (input: string) => {
  const r = parsePrintHost(input)
  return r.ok ? r.host : null
}
const error = (input: string) => {
  const r = parsePrintHost(input)
  return r.ok ? null : r.error
}

describe('parsePrintHost', () => {
  it('accepts the private addresses a spa network uses', () => {
    expect(host('192.168.1.20')).toBe('192.168.1.20')
    expect(host('10.12.1.88')).toBe('10.12.1.88')
    expect(host('172.16.0.5')).toBe('172.16.0.5')
    expect(host('172.31.255.254')).toBe('172.31.255.254')
    expect(host('169.254.10.2')).toBe('169.254.10.2')
  })

  it('accepts a .local name and completes a bare computer name', () => {
    expect(host('Recepcion-iMac.local')).toBe('recepcion-imac.local')
    expect(host('recepcion-imac')).toBe('recepcion-imac.local')
    expect(host('MacBook-Air')).toBe('macbook-air.local')
  })

  it('tolerates what gets pasted around the address', () => {
    expect(host('  192.168.1.20  ')).toBe('192.168.1.20')
    expect(host('ws://192.168.1.20:8182/')).toBe('192.168.1.20')
    expect(host('http://recepcion-imac.local:8182')).toBe('recepcion-imac.local')
    expect(host('recepcion-imac.local.')).toBe('recepcion-imac.local')
    expect(host('192.168.001.020')).toBe('192.168.1.20')
  })

  it('sends this same computer back to the local option', () => {
    for (const self of ['localhost', '127.0.0.1', 'LOCALHOST', 'localhost.qz.io']) {
      expect(error(self)).toMatch(/esta misma computadora/)
    }
  })

  it('rejects addresses the browser would block: public IPs and other domains', () => {
    expect(error('8.8.8.8')).toMatch(/no es una dirección de la red del spa/)
    expect(error('172.32.0.1')).toMatch(/no es una dirección de la red del spa/)
    expect(error('192.169.1.1')).toMatch(/no es una dirección de la red del spa/)
    expect(error('impresora.mimosaretreat.com')).toMatch(/terminado en \.local/)
  })

  it('rejects what is not an address at all', () => {
    expect(error('')).toMatch(/dirección IP/)
    expect(error('   ')).toMatch(/dirección IP/)
    expect(error('192.168.1')).toMatch(/no es una dirección IP completa/)
    expect(error('192.168.1.256')).toMatch(/no es una dirección IP completa/)
    expect(error('la mac de recepción')).toMatch(/no es un nombre de computadora válido/)
    expect(error('-imac.local')).toMatch(/no es un nombre de computadora válido/)
  })
})
