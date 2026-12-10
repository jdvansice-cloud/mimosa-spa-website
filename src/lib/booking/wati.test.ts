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

// The real sender, with only the network replaced: what goes to WATI for a
// number of another country, and that the whole answer of WATI comes back (the
// gift card delivery reads `info` and `validWhatsAppNumber` from it).
describe('sendTemplateMessage and what WATI answers', () => {
  const originalFetch = global.fetch
  const urlOf = () => String((global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])
  const load = async () => {
    vi.stubEnv('WATI_ACCESS_TOKEN', 'test-token')
    vi.resetModules()
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {})
    return (await import('./wati')).sendTemplateMessage
  }

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('sends a number of another country as it was written, and a Panamanian one with 507', async () => {
    const send = await load()
    global.fetch = vi.fn(async () => Response.json({ result: true, validWhatsAppNumber: true })) as unknown as typeof fetch
    await send('13055551234', 'giftcard_entrega_b', [])
    expect(urlOf()).toContain('whatsappNumber=13055551234')

    global.fetch = vi.fn(async () => Response.json({ result: true, validWhatsAppNumber: true })) as unknown as typeof fetch
    await send('6612-4546', 'giftcard_entrega_b', [])
    expect(urlOf()).toContain('whatsappNumber=50766124546')
  })

  it('hands back that the number is not on WhatsApp, and the reason of a refusal', async () => {
    const send = await load()
    global.fetch = vi.fn(async () => Response.json({ result: true, validWhatsAppNumber: false })) as unknown as typeof fetch
    expect(await send('50766124546', 'giftcard_entrega_b', [])).toMatchObject({ result: true, validWhatsAppNumber: false })

    global.fetch = vi.fn(async () => Response.json({ result: false, info: 'Template not found' })) as unknown as typeof fetch
    expect(await send('50766124546', 'giftcard_entrega_b', [])).toMatchObject({ result: false, info: 'Template not found' })
  })

  // An ordinary send (a confirmation, a reminder) has the client's number in
  // its address and their name among its values, and WATI's answer repeats
  // both, with the contact it holds. The log is read by everyone who can open
  // the project: it says which template went and how WATI answered.
  describe('what an ordinary send writes to the log', () => {
    const parameters = [
      { name: '1', value: 'Mariela Quintero' },
      { name: '3', value: 'jueves, 10 de diciembre' },
    ]
    const written = () =>
      (['log', 'warn', 'error'] as const)
        .flatMap((m) => vi.mocked(console[m]).mock.calls)
        .flat()
        .map(String)
        .join('\n')

    it('sends the number and the values, hands back the whole answer, and logs the template, the status and the time alone', async () => {
      const send = await load()
      const answer = {
        result: true,
        phone_number: '50766124546',
        template_name: 'confirmacion_cita2',
        parameteres: parameters,
        contact: { wAid: '50766124546', firstName: 'Mariela', fullName: 'Mariela Quintero', phone: '50766124546' },
        validWhatsAppNumber: true,
      }
      global.fetch = vi.fn(async () => Response.json(answer)) as unknown as typeof fetch

      const got = await send('6612-4546', 'confirmacion_cita2', parameters)

      expect(got).toEqual(answer)
      expect(urlOf()).toContain('whatsappNumber=50766124546')
      const init = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as RequestInit
      expect(JSON.parse(String(init.body)).parameters).toEqual(parameters)
      expect(written()).toContain('WATI request: POST /api/v1/sendTemplateMessage template=confirmacion_cita2 parameters=1, 3')
      expect(written()).toMatch(
        /WATI response: 200 in \d+ ms \{"result":true,"template_name":"confirmacion_cita2","validWhatsAppNumber":true\}/
      )
      expect(written()).not.toContain('66124546')
      expect(written()).not.toContain('Mariela')
      expect(written()).not.toContain('10 de diciembre')
    })

    it('logs the reason WATI gives for a refusal, without the number it repeats', async () => {
      const send = await load()
      const answer = { result: false, info: 'No open session for 50766124546' }
      global.fetch = vi.fn(async () => Response.json(answer)) as unknown as typeof fetch

      expect(await send('50766124546', 'confirmacion_cita2', parameters)).toEqual(answer)

      expect(written()).toContain('"result":false')
      expect(written()).toContain('No open session for [not logged]')
      expect(written()).not.toContain('66124546')
    })
  })

  // A gift card's link is the card itself: the send that carries it asks for
  // its values to be kept out of the log, like a sign-in code.
  it('writes the values of a secret send to no log, in the request or in what WATI answers', async () => {
    const send = await load()
    global.fetch = vi.fn(async () =>
      Response.json({ result: true, validWhatsAppNumber: true, parameteres: [{ name: 'tarjeta', value: 'tok-secret-1' }] })
    ) as unknown as typeof fetch

    const answer = await send('50766124546', 'giftcard_entrega_b', [{ name: 'tarjeta', value: 'tok-secret-1' }], { secret: true })

    expect(answer).toMatchObject({ result: true, validWhatsAppNumber: true })
    expect(JSON.stringify((global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0])).toContain('tok-secret-1')
    const written = (['log', 'warn', 'error'] as const)
      .flatMap((m) => vi.mocked(console[m]).mock.calls)
      .flat()
      .map(String)
      .join('\n')
    expect(written).not.toContain('tok-secret-1')
    expect(written).toContain('giftcard_entrega_b')
  })

  // A gift card's order is marked before its message leaves. With no time
  // limit, a WATI that never answered left the order as sent until the
  // server stopped the run, and nobody was told.
  it('gives up, and says so, when WATI does not answer within the time the caller gives', async () => {
    const send = await load()
    global.fetch = vi.fn((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    ) as unknown as typeof fetch

    expect(await send('50766124546', 'giftcard_entrega_b', [], { timeoutMs: 20 })).toEqual({ result: false, error: 'WATI did not answer' })
  }, 1500)

  it('sets no time limit for a caller that gives none', async () => {
    const send = await load()
    global.fetch = vi.fn(async () => Response.json({ result: true, validWhatsAppNumber: true })) as unknown as typeof fetch

    await send('50766124546', 'confirmacion_cita2', [])

    const init = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as RequestInit
    expect(init.signal).toBeUndefined()
  })

  // WATI's text for an HTTP error may repeat the values it was sent.
  it('keeps the values of a secret send out of the log and out of the reason when WATI answers with an error', async () => {
    const send = await load()
    global.fetch = vi.fn(async () =>
      new Response('Bad request: tarjeta "tok-secret-1" is not valid', { status: 400 })
    ) as unknown as typeof fetch

    const answer = await send('50766124546', 'giftcard_entrega_b', [{ name: 'tarjeta', value: 'tok-secret-1' }], { secret: true })

    expect(answer.result).toBe(false)
    expect(answer.error).toContain('HTTP 400')
    expect(answer.error).toContain('is not valid')
    expect(answer.error).not.toContain('tok-secret-1')
    const written = (['log', 'warn', 'error'] as const)
      .flatMap((m) => vi.mocked(console[m]).mock.calls)
      .flat()
      .map(String)
      .join('\n')
    expect(written).not.toContain('tok-secret-1')
    expect(written).toContain('400')
  })

  // WATI's JSON may write accents and emoji as \u escapes, in either case of
  // hex, so a secret value is kept out in those forms too (a couples booking's
  // confirmation carries the companion's name).
  describe('a secret send whose values WATI repeats in another form', () => {
    const COUPLES = '💑 Cita en pareja con María: Mimosa Relax - 60 min + Piedras Calientes - 60 min'
    const parameters = [{ name: '1', value: 'María' }, { name: '7', value: COUPLES }]
    /** The companion's name as it reads raw, and \u-escaped in lower- and upper-case hex. */
    const NAME_FORMS = ['María', 'Mar\\u00eda', 'Mar\\u00EDa']
    const written = () =>
      (['log', 'warn', 'error'] as const)
        .flatMap((m) => vi.mocked(console[m]).mock.calls)
        .flat()
        .map(String)
        .join('\n')

    it.each([
      ['as sent', '{"message":"Invalid parameter","parameters":[{"name":"1","value":"María"},{"name":"7","value":"' + COUPLES + '"}]}'],
      ['escaped, lower-case hex', '{"message":"Invalid parameter","parameters":[{"name":"1","value":"Mar\\u00eda"},' +
        '{"name":"7","value":"\\ud83d\\udc91 Cita en pareja con Mar\\u00eda: Mimosa Relax - 60 min + Piedras Calientes - 60 min"}]}'],
      ['escaped, upper-case hex', '{"message":"Invalid parameter","parameters":[{"name":"1","value":"Mar\\u00EDa"},' +
        '{"name":"7","value":"\\uD83D\\uDC91 Cita en pareja con Mar\\u00EDa: Mimosa Relax - 60 min + Piedras Calientes - 60 min"}]}'],
    ])('values repeated %s are in neither the log nor the reason', async (_how, body) => {
      const send = await load()
      global.fetch = vi.fn(async () => new Response(body, { status: 400 })) as unknown as typeof fetch

      const answer = await send('50766124546', 'confirmacion_cita2', parameters, { secret: true })

      expect(answer.result).toBe(false)
      expect(answer.error).toContain('HTTP 400')
      expect(answer.error).toContain('Invalid parameter')
      for (const form of NAME_FORMS) {
        expect(answer.error).not.toContain(form)
        expect(written()).not.toContain(form)
      }
      expect(written()).toContain('400')
    })

    it('a whole value repeated escaped (upper-case hex, the emoji as its surrogate pair) is masked whole', async () => {
      const send = await load()
      const body = '{"parameters":[{"name":"7","value":"\\uD83D\\uDC91 Cita en pareja con Mar\\u00EDa: Mimosa Relax - 60 min + Piedras Calientes - 60 min"}]}'
      global.fetch = vi.fn(async () => new Response(body, { status: 400 })) as unknown as typeof fetch

      const answer = await send('50766124546', 'confirmacion_cita2', [{ name: '7', value: COUPLES }], { secret: true })

      expect(answer.error).toBe('HTTP 400: {"parameters":[{"name":"7","value":"[not logged]"}]}')
      for (const form of NAME_FORMS) expect(written()).not.toContain(form)
    })

    it('an ordinary send still logs what WATI answers, as before', async () => {
      const send = await load()
      global.fetch = vi.fn(async () => new Response('Bad request: "María" is not valid', { status: 400 })) as unknown as typeof fetch

      const answer = await send('50766124546', 'confirmacion_cita2', parameters)

      expect(answer.error).toBe('HTTP 400: Bad request: "María" is not valid')
      expect(written()).toContain('Bad request: "María" is not valid')
    })

    const confirmation = {
      clientName: 'Mariela Quintero',
      clientPhone: '50766124546',
      locationName: 'Mimosa Costa del Este',
      date: '10 de enero de 2030',
      time: '10:00 a. m.',
      services: [COUPLES],
      totalDuration: 60,
      therapistName: 'Por asignar',
    }
    const loadConfirmation = async () => {
      await load()
      return (await import('./wati')).sendBookingConfirmation
    }

    it('a booking confirmation sent as secret keeps its values out of the log and the reason', async () => {
      const sendBookingConfirmation = await loadConfirmation()
      global.fetch = vi.fn(async () =>
        new Response('{"parameters":[{"name":"7","value":"\\ud83d\\udc91 Cita en pareja con Mar\\u00eda: Mimosa Relax - 60 min + Piedras Calientes - 60 min"}]}', { status: 400 })
      ) as unknown as typeof fetch

      const answer = await sendBookingConfirmation(confirmation, { secret: true })

      expect(answer.result).toBe(false)
      for (const form of NAME_FORMS) {
        expect(answer.error).not.toContain(form)
        expect(written()).not.toContain(form)
      }
    })

    // A whole value is missed when WATI escapes more than JSON must (a .NET
    // encoder writes "+" as \u002B) or repeats only part of it: the name
    // itself, handed over as an extra term, is masked in every form too.
    it.each([
      ['with "+" escaped and the name in upper-case hex', '{"parameters":[{"name":"7","value":' +
        '"\\uD83D\\uDC91 Cita en pareja con Mar\\u00EDa: Mimosa Relax - 60 min \\u002B Piedras Calientes - 60 min"}]}'],
      ['cut short, the name as sent', 'Bad request: parameter 7 is too long near "con María:"'],
      ['cut short, the name in lower-case hex', 'Bad request: parameter 7 is too long near "con Mar\\u00eda:"'],
    ])('a secret confirmation with the name to mask: a value repeated %s keeps the name out', async (_how, body) => {
      const sendBookingConfirmation = await loadConfirmation()
      global.fetch = vi.fn(async () => new Response(body, { status: 400 })) as unknown as typeof fetch

      const answer = await sendBookingConfirmation(confirmation, { secret: true, mask: ['María'] })

      expect(answer.result).toBe(false)
      expect(answer.error).toContain('HTTP 400')
      for (const form of NAME_FORMS) {
        expect(answer.error).not.toContain(form)
        expect(written()).not.toContain(form)
      }
    })

    it('a name to mask changes nothing in an ordinary send', async () => {
      const sendBookingConfirmation = await loadConfirmation()
      global.fetch = vi.fn(async () => new Response('Bad request: "María"', { status: 400 })) as unknown as typeof fetch

      const answer = await sendBookingConfirmation(confirmation, { mask: ['María'] })

      expect(answer.error).toBe('HTTP 400: Bad request: "María"')
    })

    it('a booking confirmation sent without options is an ordinary send, as before', async () => {
      const sendBookingConfirmation = await loadConfirmation()
      global.fetch = vi.fn(async () => new Response('Bad request: "María"', { status: 400 })) as unknown as typeof fetch

      const answer = await sendBookingConfirmation(confirmation)

      expect(answer.error).toBe('HTTP 400: Bad request: "María"')
      const init = (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1] as RequestInit
      expect(JSON.parse(String(init.body)).parameters[6]).toEqual({ name: '7', value: COUPLES })
    })
  })

  it('does not call WATI for a number too short to be complete', async () => {
    const send = await load()
    global.fetch = vi.fn() as unknown as typeof fetch
    expect(await send('5073983737', 'giftcard_entrega_b', [])).toMatchObject({ result: false, error: 'placeholder phone' })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  // A number with a digit missing is still most of a client's number: the
  // line that says a send was refused names the template, not the number.
  it('says in the log that a send was refused, without the number', async () => {
    const send = await load()
    global.fetch = vi.fn() as unknown as typeof fetch

    await send('5073983737', 'giftcard_entrega_b', [])

    const written = (['log', 'warn', 'error'] as const)
      .flatMap((m) => vi.mocked(console[m]).mock.calls)
      .flat()
      .map(String)
      .join('\n')
    expect(written).toContain('WATI send not attempted: the number cannot receive WhatsApp (template: giftcard_entrega_b)')
    expect(written).not.toContain('3983737')
    expect(console.error).not.toHaveBeenCalled()
  })
})

// The delivery check of the gift cards asks WATI what it holds for a number.
// The answer is a conversation: nothing of it is written to a log.
describe('getRecentMessages', () => {
  const originalFetch = global.fetch
  const calls = () => (global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
  const load = async () => {
    vi.stubEnv('WATI_ACCESS_TOKEN', 'test-token')
    vi.stubEnv('WATI_API_URL', 'https://wati.example/1036696')
    vi.resetModules()
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {})
    return (await import('./wati')).getRecentMessages
  }
  const written = () =>
    (['log', 'warn', 'error'] as const).flatMap((m) => vi.mocked(console[m]).mock.calls).flat().map(String).join('\n')

  afterEach(() => {
    global.fetch = originalFetch
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('asks for the number\'s latest messages and hands back the list', async () => {
    const ask = await load()
    const items = [{ eventType: 'broadcastMessage', statusString: 'DELIVERED', finalText: 'Hola Prueba' }]
    global.fetch = vi.fn(async () => Response.json({ result: 'success', messages: { items } })) as unknown as typeof fetch

    expect(await ask('6612-4546')).toEqual({ ok: true, items })

    expect(String(calls()[0][0])).toBe('https://wati.example/1036696/api/v1/getMessages/50766124546?pageSize=30&pageNumber=1')
    expect(calls()[0][1]).toMatchObject({ headers: { Authorization: 'Bearer test-token' } })
    expect((calls()[0][1] as { method?: string }).method ?? 'GET').toBe('GET')
  })

  it('writes nothing of the conversation to a log', async () => {
    const ask = await load()
    global.fetch = vi.fn(async () =>
      Response.json({ result: 'success', messages: { items: [{ finalText: 'Hola Prueba, texto privado' }] } })
    ) as unknown as typeof fetch

    await ask('50766124546')

    expect(written()).not.toContain('texto privado')
  })

  it('does not ask about a number no message can be sent to', async () => {
    const ask = await load()
    global.fetch = vi.fn() as unknown as typeof fetch

    expect(await ask('50760000000')).toEqual({ ok: false, error: 'placeholder phone' })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  // The check asks about many numbers in one run of the cron: one question
  // WATI never answers must end.
  it('gives up, and says so, when WATI does not answer in time', async () => {
    const ask = await load()
    global.fetch = vi.fn((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    ) as unknown as typeof fetch

    expect(await ask('50766124546', 30, 20)).toEqual({ ok: false, error: 'WATI did not answer' })
  }, 1500)

  it('says so when WATI answers with an error, with something that is not a list, or not at all', async () => {
    const ask = await load()
    global.fetch = vi.fn(async () => new Response('down', { status: 500 })) as unknown as typeof fetch
    expect(await ask('50766124546')).toEqual({ ok: false, error: 'HTTP 500' })

    global.fetch = vi.fn(async () => Response.json({ result: false, info: 'Invalid contact' })) as unknown as typeof fetch
    expect(await ask('50766124546')).toEqual({ ok: false, error: 'no message list' })

    global.fetch = vi.fn(async () => { throw new Error('socket hang up') }) as unknown as typeof fetch
    expect(await ask('50766124546')).toMatchObject({ ok: false, error: expect.stringContaining('socket hang up') })
  })
})
