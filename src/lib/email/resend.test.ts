import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Call = { url: string; init: { headers: Record<string, string>; body: string } }

const fetchMock = vi.fn()

async function load(env: Record<string, string> = {}) {
  vi.resetModules()
  vi.stubEnv('RESEND_API_KEY', 'test-key')
  vi.stubEnv('MAILER_EMAIL_FROM', '')
  vi.stubEnv('MAILER_REPLY_TO', '')
  vi.stubEnv('GIFTCARD_TEST_MODE', '')
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  return await import('./resend')
}

function lastCall(): Call {
  const c = fetchMock.mock.calls.at(-1)!
  return { url: c[0], init: c[1] }
}
function jsonRes(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('sendEmail', () => {
  it('offer kind uses the offer sender and passes headers through', async () => {
    fetchMock.mockResolvedValue(jsonRes(200, { id: 'e1' }))
    const { sendEmail } = await load()
    const r = await sendEmail({
      to: 'a@b.com', subject: 'S', html: '<p>x</p>', kind: 'offer',
      headers: { 'List-Unsubscribe': '<u>' },
    })
    expect(r).toEqual({ ok: true, id: 'e1' })
    const body = JSON.parse(lastCall().init.body)
    expect(body.from).toBe('Mimosa Spa Retreat <hola@novedades.mimosaretreat.com>')
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<u>' })
    expect(body.reply_to).toBeUndefined()
  })

  it('offer kind uses MAILER_REPLY_TO, an explicit replyTo wins', async () => {
    fetchMock.mockResolvedValue(jsonRes(200, { id: 'e1' }))
    const { sendEmail } = await load({ MAILER_REPLY_TO: 'reply@mimosa.com' })
    await sendEmail({ to: 'a@b.com', subject: 'S', html: 'x', kind: 'offer' })
    expect(JSON.parse(lastCall().init.body).reply_to).toBe('reply@mimosa.com')
    await sendEmail({ to: 'a@b.com', subject: 'S', html: 'x', kind: 'offer', replyTo: 'own@x.com' })
    expect(JSON.parse(lastCall().init.body).reply_to).toBe('own@x.com')
  })

  it('existing kinds keep their sender and send no headers field', async () => {
    fetchMock.mockResolvedValue(jsonRes(200, { id: 'e1' }))
    const { sendEmail } = await load()
    await sendEmail({ to: 'a@b.com', subject: 'S', html: 'x', kind: 'purchase' })
    const body = JSON.parse(lastCall().init.body)
    expect(body.from).toBe('Mimosa Spa Retreat <compras@mimosaretreat.com>')
    expect('headers' in body).toBe(false)
  })
})

describe('sendEmailBatch', () => {
  it('posts an array to the batch endpoint and returns ids in order', async () => {
    fetchMock.mockResolvedValue(jsonRes(200, { data: [{ id: 'i1' }, { id: 'i2' }] }))
    const { sendEmailBatch } = await load({ MAILER_REPLY_TO: 'reply@mimosa.com' })
    const r = await sendEmailBatch([
      { to: 'a@b.com', subject: 'A', html: '1', headers: { 'List-Unsubscribe': '<u>' } },
      { to: 'c@d.com', subject: 'B', html: '2' },
    ])
    expect(r).toEqual({ ok: true, ids: ['i1', 'i2'] })
    const c = lastCall()
    expect(c.url).toBe('https://api.resend.com/emails/batch')
    const body = JSON.parse(c.init.body)
    expect(body).toHaveLength(2)
    expect(body[0].from).toBe('Mimosa Spa Retreat <hola@novedades.mimosaretreat.com>')
    expect(body[0].to).toEqual(['a@b.com'])
    expect(body[0].headers).toEqual({ 'List-Unsubscribe': '<u>' })
    expect('headers' in body[1]).toBe(false)
    expect(body[1].reply_to).toBe('reply@mimosa.com')
  })

  it('applies the [TEST] prefix', async () => {
    fetchMock.mockResolvedValue(jsonRes(200, { data: [{ id: 'i1' }] }))
    const { sendEmailBatch } = await load({ GIFTCARD_TEST_MODE: '1' })
    await sendEmailBatch([{ to: 'a@b.com', subject: 'A', html: '1' }])
    expect(JSON.parse(lastCall().init.body)[0].subject).toBe('[TEST] A')
  })

  it('rejects more than 100 items before calling fetch', async () => {
    const { sendEmailBatch } = await load()
    const items = Array.from({ length: 101 }, () => ({ to: 'a@b.com', subject: 'A', html: '1' }))
    await expect(sendEmailBatch(items)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('empty batch is ok and does not call fetch', async () => {
    const { sendEmailBatch } = await load()
    expect(await sendEmailBatch([])).toEqual({ ok: true, ids: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('HTTP 422 returns ok false with null ids', async () => {
    fetchMock.mockResolvedValue(jsonRes(422, { message: 'bad' }))
    const { sendEmailBatch } = await load()
    const r = await sendEmailBatch([
      { to: 'a@b.com', subject: 'A', html: '1' },
      { to: 'c@d.com', subject: 'B', html: '2' },
    ])
    expect(r).toEqual({ ok: false, ids: [null, null], error: 'bad' })
  })

  it('network error does not throw', async () => {
    fetchMock.mockRejectedValue(new Error('down'))
    const { sendEmailBatch } = await load()
    const r = await sendEmailBatch([{ to: 'a@b.com', subject: 'A', html: '1' }])
    expect(r).toEqual({ ok: false, ids: [null], error: 'down' })
  })

  it('no API key returns not configured without fetch', async () => {
    const { sendEmailBatch } = await load({ RESEND_API_KEY: '' })
    const r = await sendEmailBatch([{ to: 'a@b.com', subject: 'A', html: '1' }])
    expect(r).toEqual({ ok: false, ids: [null], error: 'RESEND_API_KEY not set' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
