import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { isPlaceholderPhone, sendTemplateMessage } from './wati'

describe('isPlaceholderPhone', () => {
  it('flags the bare 6000-0000 placeholder', () => {
    expect(isPlaceholderPhone('60000000')).toBe(true)
  })
  it('flags the fully-normalized 50760000000 placeholder', () => {
    expect(isPlaceholderPhone('50760000000')).toBe(true)
  })
  it('accepts a real Panama phone number', () => {
    expect(isPlaceholderPhone('50766124546')).toBe(false)
  })
  it('flags a repeated-digit number (all-same-digit tail)', () => {
    expect(isPlaceholderPhone('50711111111')).toBe(true)
  })
  it('accepts a short local-format real number after normalization', () => {
    expect(isPlaceholderPhone('6612-4546')).toBe(false)
  })
})

// The six digits are a way in for ten minutes: they must not sit in the
// server log, where everyone who can read logs would find them.
describe('sendOtpCode', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('sends the code and writes it to no log, in the request or in what WATI answers', async () => {
    vi.stubEnv('WATI_ACCESS_TOKEN', 'test-token')
    vi.resetModules()
    const { sendOtpCode } = await import('./wati')
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map((spy) =>
      spy.mockImplementation(() => {})
    )
    // WATI answers with the parameters it was sent.
    global.fetch = vi.fn(async () =>
      Response.json({ result: true, template_name: 'codigo_verificacion', parameteres: [{ name: '1', value: '482913' }] })
    ) as unknown as typeof fetch

    const sent = await sendOtpCode('50766124546', '482913')

    expect(sent.result).toBe(true)
    expect(JSON.stringify((global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0])).toContain('482913')
    const written = logs.flatMap((spy) => spy.mock.calls).flat().map(String).join('\n')
    expect(written).not.toContain('482913')
    expect(written).toContain('codigo_verificacion')
  })
})

describe('sendTemplateMessage with a placeholder phone', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = vi.fn() as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('never calls fetch and returns result:false', async () => {
    // WATI_ACCESS_TOKEN is read once at module load, so its configured state
    // in this test run depends on the environment — but either way (not
    // configured, or configured-and-placeholder-blocked) fetch must never
    // be reached for a placeholder phone.
    const r = await sendTemplateMessage('50760000000', 'confirmacion_cita2', [])
    expect(r.result).toBe(false)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
