import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QzError, type Qz } from './client'
import { PRINT_HOST_STORAGE_KEY } from './printHost'
import { getSavedPrinter, resolvePrinter, savePrinter } from './labelPrinter'

const BROTHER = 'Brother DCP-T510W series'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  })
})

/** A QZ Tray that sees `names` and whose computer's default printer is `osDefault`. */
function fakeQz(names: string[], osDefault = '') {
  const calls: string[] = []
  const qz = {
    printers: {
      find: async (query?: string) => {
        calls.push(query === undefined ? 'find()' : `find(${query})`)
        if (query === undefined) return names
        const hit = names.find((n) => n.toLowerCase().includes(query.toLowerCase()))
        if (!hit) throw new Error('Specified printer could not be found.')
        return hit
      },
      getDefault: async () => {
        calls.push('getDefault')
        return osDefault
      },
    },
  }
  return { qz: qz as unknown as Qz, calls }
}

const failure = async (qz: Qz): Promise<QzError> => {
  try {
    await resolvePrinter(qz)
  } catch (e) {
    if (e instanceof QzError) return e
    throw e
  }
  throw new Error('a printer was chosen')
}

describe('resolvePrinter', () => {
  it('uses the label printer it finds by name', async () => {
    const { qz } = fakeQz([BROTHER, 'D520'], BROTHER)
    const { name, profile } = await resolvePrinter(qz)
    expect(name).toBe('D520')
    expect(profile.hint).toBe('D520')
  })

  it("never sends a label to the computer's default printer", async () => {
    const { qz, calls } = fakeQz([BROTHER, 'Microsoft Print to PDF'], BROTHER)
    const error = await failure(qz)
    expect(error.kind).toBe('printer')
    expect(error.printers).toEqual([BROTHER, 'Microsoft Print to PDF'])
    expect(calls).not.toContain('getDefault')
  })

  it('says to point this computer at the one that has the printer', async () => {
    const { qz } = fakeQz([BROTHER], BROTHER)
    const error = await failure(qz)
    expect(error.message).toContain('en esta computadora')
    expect(error.message).toContain('«Impresora: Cambiar»')
  })

  it('names the other computer when the label printer is missing there', async () => {
    store.set(PRINT_HOST_STORAGE_KEY, '192.168.1.20')
    const { qz } = fakeQz([BROTHER], BROTHER)
    const error = await failure(qz)
    expect(error.message).toContain('en 192.168.1.20')
    expect(error.message).not.toContain('«Impresora: Cambiar»')
  })

  it('does not offer a list to pick from when QZ Tray lists no printer', async () => {
    const { qz } = fakeQz([])
    const error = await failure(qz)
    expect(error.printers).toEqual([])
    expect(error.message).not.toContain('selecciónala')
  })

  it('forgets a printer remembered before the default printer was ruled out', async () => {
    store.set('giftcard-qz-printer-v2', BROTHER)
    const { qz } = fakeQz([BROTHER, 'D520'], BROTHER)
    expect((await resolvePrinter(qz)).name).toBe('D520')
  })

  it('uses a printer that was picked by hand, even with another name', async () => {
    savePrinter('Etiquetas recepcion')
    const { qz } = fakeQz(['Etiquetas recepcion', BROTHER], BROTHER)
    const { name, profile } = await resolvePrinter(qz)
    expect(name).toBe('Etiquetas recepcion')
    expect(profile.hint).toBe('D520')
  })

  it('looks for the label printer again when the picked one is gone', async () => {
    savePrinter('Star TSP143 (STR_T-001)')
    const { qz } = fakeQz([BROTHER, 'D520'], BROTHER)
    expect((await resolvePrinter(qz)).name).toBe('D520')
  })

  it('remembers a picked printer only for the computer it was picked on', async () => {
    // Picked while this computer printed through its own QZ Tray…
    savePrinter(BROTHER)
    expect(getSavedPrinter()).toBe(BROTHER)

    // …then it is told to print through the front-desk Mac, which has a printer of the same name.
    store.set(PRINT_HOST_STORAGE_KEY, '192.168.1.20')
    expect(getSavedPrinter()).toBeNull()
    const { qz } = fakeQz([BROTHER, 'D520'], BROTHER)
    expect((await resolvePrinter(qz)).name).toBe('D520')

    // Back on its own QZ Tray, its own choice is still there.
    store.delete(PRINT_HOST_STORAGE_KEY)
    expect(getSavedPrinter()).toBe(BROTHER)
  })
})
