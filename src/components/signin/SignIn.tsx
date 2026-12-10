'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Check, Loader2, Mail, MessageCircle, RefreshCw } from 'lucide-react'
import { PhoneInput } from '@/components/shared/PhoneInput'
import { getClient } from '@/lib/supabase/client'
import { channelsAfterRegistration } from '@/lib/portal/signInChannels'
import { isSendableWhatsAppNumber, whatsAppNumber } from '@/lib/portal/phones'
import {
  sameFirstName,
  signInReducer,
  toSelectedClient,
  withoutRepeatedCountryCode,
  type ClientOption,
  type SelectedClient,
  type SignInEvent,
  type SignInState,
  type SignInVia,
} from '@/lib/signin/machine'

// The sign-in of the booking panel and the checkout: WhatsApp first, email as
// the other option, a new client registered on the way. The screens follow
// lib/signin/machine.ts; the calls are the booking widget's (AuthStep.tsx),
// with the same protections: a WhatsApp code signs in the phone's own
// account, an email code the email's own, and the server links a client only
// when Mindbody proves the phone or the email (lib/portal/clientLink.ts).

interface SignInProps {
  locale: string
  /** The heading of the first screen; "Confirma que eres tú" when not given. */
  title?: string
  /** A line under the WhatsApp screen's heading (checkout says why the code); none when not given. */
  subtitle?: string
  /**
   * Called once, with the client the server linked to the session and its
   * name as the server answered it (undefined when an open session is
   * reused), so the host can show who is booking.
   */
  onSignedIn(clientId: number, clientName?: string): void
}

/** What a claimed account is updated with, once the typed email and WhatsApp have both taken a code. */
interface PendingUpdate {
  firstName: string
  lastName: string
  email: string
  phone: string
}

interface RegisterAnswer {
  client?: { Id: number; FirstName?: string; LastName?: string; Email?: string | null; MobilePhone?: string | null }
  existingClient?: boolean
  needsEmail?: boolean
  error?: string
}

/** The made-up address of a phone's own account (lib/portal/clientLink.ts): no mailbox to offer back. */
const PHONE_ACCOUNT_DOMAIN = '@auth.mimosaspa.app'

const INPUT =
  'min-h-[44px] w-full rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-dark focus:border-gold focus:outline-none focus:ring-1 focus:ring-gold disabled:opacity-60'
const PRIMARY =
  'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gold px-6 py-3 text-base font-semibold text-dark shadow-sm transition-colors hover:bg-gold-600 disabled:opacity-60'
const SECONDARY =
  'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-dark px-4 text-sm font-semibold text-dark disabled:opacity-60'
const LINK =
  'inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-gold-700 hover:underline disabled:opacity-60'
const LABEL = 'mb-1 block text-xs font-medium text-dark'
const HEADING = 'text-lg font-display font-semibold text-dark focus:outline-none'

/** Sends JSON; the answer, or an Error carrying the answer's `error` (written for the visitor) or `fallback`. */
async function sendJson<T>(url: string, body: unknown, fallback: string, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error || fallback)
  return data as T
}

/**
 * A screen's heading (focused when the screen changes), with the host's line
 * under it when there is one. Without a line it is the heading alone, as before.
 */
export function ScreenHeading({ id, title, subtitle }: { id: string; title: string; subtitle?: string }) {
  const h2 = (
    <h2 id={`${id}-heading`} tabIndex={-1} className={HEADING}>
      {title}
    </h2>
  )
  if (!subtitle) return h2
  return (
    <div>
      {h2}
      <p className="mt-1 text-sm text-warm-gray">{subtitle}</p>
    </div>
  )
}

export function SignIn({ locale, title, subtitle, onSignedIn }: SignInProps) {
  const en = locale === 'en'
  const id = useId()
  const errorId = `${id}-error`
  const emailNeededId = `${id}-email-needed`

  const [state, setState] = useState<SignInState>({ at: 'phone' })
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '', phone: '' })
  const [emailNeeded, setEmailNeeded] = useState(false)
  const [pending, setPending] = useState<PendingUpdate | null>(null)
  const [code, setCode] = useState('')
  // The last registration the route accepted, by the phone and email it was
  // made with: the same details are never sent twice (a second call could
  // make a duplicate while Mindbody's search does not see the new client yet).
  const registered = useRef<{ key: string; answer: RegisterAnswer } | null>(null)

  const signedIn = useRef(onSignedIn)
  useEffect(() => {
    signedIn.current = onSignedIn
  })

  // A session already linked to a client needs no code, as in the booking
  // widget. Which client is the server's answer, never the browser's.
  useEffect(() => {
    let cancelled = false
    const check = async () => {
      try {
        const { data: { session } } = await getClient().auth.getSession()
        if (!session?.user) return
        const res = await fetch('/api/portal/client-id')
        const data: { clientId?: number } | null = res.ok ? await res.json() : null
        if (cancelled) return
        if (data?.clientId) {
          setState({ at: 'done', clientId: data.clientId })
          signedIn.current(data.clientId)
          return
        }
        const address = session.user.email
        if (address && !address.endsWith(PHONE_ACCOUNT_DOMAIN)) setEmail(address)
      } catch {
        // Nothing to reuse: sign in as usual.
      } finally {
        if (!cancelled) setChecking(false)
      }
    }
    check()
    return () => {
      cancelled = true
    }
  }, [])

  // A new screen takes the focus: its code box, or its heading.
  const screen = state.at === 'claim-code' ? `claim-${state.stage}` : state.at
  const focusId = state.at === 'code' || state.at === 'claim-code' ? `${id}-code` : `${id}-heading`
  const firstScreen = useRef(true)
  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false
      return
    }
    document.getElementById(focusId)?.focus()
  }, [screen, focusId])

  /** Runs one step at a time; what goes wrong is shown to the visitor. */
  const run = async (step: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await step()
    } catch (err) {
      setCode('')
      setError(err instanceof Error ? err.message : en ? 'Connection error' : 'Error de conexión')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const sendCode = async (via: SignInVia, client: SelectedClient) => {
    if (!(via === 'email' ? client.email : client.phone)) {
      throw new Error(
        en
          ? 'We have no way to send you a code. Please message us on WhatsApp.'
          : 'No tenemos cómo enviarte un código. Escríbenos por WhatsApp.'
      )
    }
    if (via === 'email') {
      const { error: sendError } = await getClient().auth.signInWithOtp({
        email: client.email!,
        options: { data: { mindbody_client_id: client.clientId } },
      })
      if (sendError) throw new Error(sendError.message)
      return
    }
    await sendJson(
      '/api/portal/auth/send-otp',
      { phone: client.phone, clientId: client.clientId, clientName: client.clientName },
      en ? 'We could not send the code by WhatsApp' : 'Error al enviar código por WhatsApp'
    )
  }

  /**
   * Moves to the next screen. A screen that waits for a code gets the code
   * sent first; if it cannot be sent, the visitor stays where they are. With
   * `moveFirst` the screen changes before the send, and a failed send is
   * shown on the code screen, where "Reenviar código" tries again.
   */
  const advance = async (event: SignInEvent, { moveFirst = false } = {}) => {
    const next = signInReducer(state, event)
    if (next === state) return
    const send =
      next.at === 'code'
        ? () => sendCode(next.via, next.client)
        : next.at === 'claim-code'
          ? () => sendCode(next.stage, next.client)
          : null
    if (send && !moveFirst) await send()
    setCode('')
    setState(next)
    if (next.at === 'done') signedIn.current(next.clientId, next.clientName)
    if (send && moveFirst) await send()
  }

  /** Back to an entry screen, or across to the other one. */
  const switchTo = (type: 'USE_EMAIL' | 'USE_WHATSAPP') => {
    setError(null)
    setNotice(null)
    setCode('')
    // A new number may take WhatsApp: ask for the email again only if needed.
    setEmailNeeded(false)
    setState((s) => signInReducer(s, { type }))
  }

  const lookUp = (credential: string) =>
    run(async () => {
      const data = await sendJson<{ notFound?: boolean; clients?: ClientOption[] }>(
        '/api/portal/auth/lookup',
        { credential },
        en ? 'We could not look up your account' : 'Error al buscar cuenta'
      )
      await advance({ type: 'LOOKED_UP', clients: data.notFound ? [] : (data.clients ?? []), credential })
    })

  const submitPhone = (ev: FormEvent) => {
    ev.preventDefault()
    // WATI format: country code + number, no "+".
    const full = withoutRepeatedCountryCode(phone)
    if (!full) {
      setError(en ? 'Enter your phone number' : 'Ingresa tu número de teléfono')
      return
    }
    if (full.length < 10) {
      setError(en ? 'Enter your full number (e.g. 6612 3456)' : 'Escribe tu número completo (ej: 6612 3456)')
      return
    }
    lookUp(full)
  }

  const submitEmail = (ev: FormEvent) => {
    ev.preventDefault()
    const address = email.trim()
    if (!address.includes('@') || !address.includes('.')) {
      setError(en ? 'Enter a valid email' : 'Correo electrónico inválido')
      return
    }
    lookUp(address)
  }

  /**
   * Whether the registration must carry an email: Mindbody asked for one, or
   * the WhatsApp number cannot take a code (a landline), which leaves the
   * email as the only way in. The route refuses the same number without one.
   */
  const emailRequiredFor = (s: Extract<SignInState, { at: 'register' }>) =>
    emailNeeded || (s.via === 'whatsapp' && !isSendableWhatsAppNumber(s.phone ?? ''))

  const submitRegister = (ev: FormEvent) => {
    ev.preventDefault()
    if (state.at !== 'register') return
    const firstName = form.firstName.trim()
    const lastName = form.lastName.trim()
    const regPhone = state.via === 'whatsapp' ? (state.phone ?? '') : withoutRepeatedCountryCode(form.phone)
    const regEmail = state.via === 'email' ? (state.email ?? '') : form.email.trim()
    if (!firstName || !lastName || !regPhone || (emailRequiredFor(state) && !regEmail)) {
      setError(en ? 'Please fill in every field' : 'Por favor completa todos los campos')
      return
    }
    if (regPhone.length < 10) {
      setError(en ? 'Enter your full number (e.g. 6612 3456)' : 'Escribe tu número completo (ej: 6612 3456)')
      return
    }
    run(async () => {
      const key = `${whatsAppNumber(regPhone)}|${regEmail.toLowerCase()}`
      let data: RegisterAnswer | null = registered.current?.key === key ? registered.current.answer : null
      if (!data?.client) {
        const res = await fetch('/api/mindbody/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register',
            firstName,
            lastName,
            ...(regEmail ? { email: regEmail } : {}),
            phone: regPhone,
            searchText: regEmail || regPhone,
            searchType: regEmail ? 'email' : 'phone',
          }),
        })
        data = await res.json().catch(() => null)
        if (!res.ok || !data?.client) {
          // The email is needed (Mindbody said so, or the phone cannot take
          // WhatsApp): the box becomes required with its line. Anything else
          // is shown as the route said it.
          if (data?.needsEmail) {
            setEmailNeeded(true)
            return
          }
          throw new Error(data?.error || (en ? 'We could not register you' : 'Error al registrar'))
        }
        registered.current = { key, answer: data }
      }

      const accountName = `${data.client.FirstName || ''} ${data.client.LastName || ''}`.trim()
      const typedName = `${firstName} ${lastName}`
      const channels = channelsAfterRegistration(
        { existingClient: data.existingClient, client: data.client },
        { email: regEmail, phone: regPhone }
      )
      const client: SelectedClient = {
        clientId: data.client.Id,
        clientName: accountName || typedName,
        email: channels.email || null,
        phone: channels.phone || null,
      }

      // The email or phone is on an existing account under another first
      // name: ask whose it is before sending anything (AuthStep's guardrail).
      if (data.existingClient && accountName && !sameFirstName(accountName, typedName)) {
        setPending({ firstName, lastName, email: regEmail, phone: regPhone })
        await advance({ type: 'REGISTERED', client, existingOtherName: typedName })
        return
      }
      // Registered: on to the code screen even if the code cannot be sent, so
      // the form is not sent again.
      await advance({ type: 'REGISTERED', client }, { moveFirst: true })
    })
  }

  /** Supabase's own check of an email code; its refusal is said in the visitor's words. */
  const verifyEmailCode = async (address: string, token: string) => {
    const { error: verifyError } = await getClient().auth.verifyOtp({ email: address, token, type: 'email' })
    if (verifyError) {
      throw new Error(
        verifyError.code === 'otp_expired'
          ? en ? 'Wrong or expired code' : 'Código incorrecto o expirado'
          : verifyError.message
      )
    }
  }

  const verify = (value: string) => {
    if (state.at !== 'code' && state.at !== 'claim-code') return
    const current = state
    const wrongCode = en ? 'Wrong code' : 'Código incorrecto'
    run(async () => {
      if (current.at === 'code' && current.via === 'email') {
        await verifyEmailCode(current.client.email!, value)
        // Linked only if this email is the client's in Mindbody. A refusal
        // ends here: without the link there is nobody to book for, so the
        // visitor is sent to try WhatsApp.
        const linkRes = await fetch('/api/portal/auth/link-account', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: current.client.clientId }),
        })
        const linked: { clientId?: number; clientName?: string; error?: string } | null = await linkRes
          .json()
          .catch(() => null)
        if (!linkRes.ok || !linked?.clientId) {
          setState(signInReducer(current, { type: 'USE_WHATSAPP' }))
          throw new Error(linked?.error || (en ? 'We could not link your account' : 'No pudimos vincular tu cuenta'))
        }
        await advance({ type: 'CODE_OK', clientId: linked.clientId, clientName: linked.clientName })
        return
      }

      if (current.at === 'code') {
        // The phone's own account, linked by the server once Mindbody has the phone.
        const data = await sendJson<{ token_hash: string; clientId: number; clientName?: string }>(
          '/api/portal/auth/verify-otp',
          { phone: current.client.phone, otp_code: value, clientId: current.client.clientId },
          wrongCode
        )
        const { error: sessionError } = await getClient().auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' })
        if (sessionError) throw new Error(sessionError.message)
        await advance({ type: 'CODE_OK', clientId: data.clientId, clientName: data.clientName })
        return
      }

      // The double check of a claimed account. First the typed email (it opens
      // the session), then the WhatsApp code is sent.
      if (current.stage === 'email') {
        await verifyEmailCode(current.client.email!, value)
        await advance({ type: 'CLAIM_EMAIL_OK' })
        return
      }
      // Then the typed WhatsApp: it only proves the phone, the email session
      // stays. Both proved, the typed details go onto the Mindbody account.
      const data = await sendJson<{ clientId: number; clientName?: string }>(
        '/api/portal/auth/verify-otp',
        { phone: current.client.phone, otp_code: value, clientId: current.client.clientId, keepSession: true },
        wrongCode
      )
      let clientName = data.clientName
      if (pending) {
        const updated = await sendJson<{ client?: { FirstName?: string; LastName?: string } }>(
          '/api/portal/profile',
          {
            clientId: data.clientId,
            updates: {
              FirstName: pending.firstName,
              LastName: pending.lastName,
              Email: pending.email,
              MobilePhone: pending.phone,
            },
          },
          en ? 'We could not update your details' : 'No se pudo actualizar tu perfil',
          'PUT'
        )
        // The name is now the one typed: as Mindbody answered the update.
        const updatedName = `${updated?.client?.FirstName ?? ''} ${updated?.client?.LastName ?? ''}`.trim()
        if (updatedName) clientName = updatedName
        setPending(null)
      }
      await advance({ type: 'CODE_OK', clientId: data.clientId, clientName })
    })
  }

  const resend = () => {
    if (state.at !== 'code' && state.at !== 'claim-code') return
    const via = state.at === 'code' ? state.via : state.stage
    const client = state.client
    run(async () => {
      await sendCode(via, client)
      setNotice(en ? 'We sent you a new code.' : 'Te enviamos un código nuevo.')
    })
  }

  const errorLine = error ? (
    <p id={errorId} role="alert" className="text-sm text-red-600">
      {error}
    </p>
  ) : null
  const describedBy = error ? errorId : undefined
  const heading = (text: string) => <ScreenHeading id={id} title={text} />
  const firstTitle = title ?? (en ? 'Confirm it’s you' : 'Confirma que eres tú')
  const divider = (
    <div className="flex items-center gap-3">
      <span className="h-px flex-1 bg-gray-200" />
      <span className="text-xs text-warm-gray">{en ? 'or' : 'o'}</span>
      <span className="h-px flex-1 bg-gray-200" />
    </div>
  )
  const spinner = <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />

  if (checking) {
    return (
      <div role="status" className="flex min-h-[120px] items-center justify-center text-gold">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span className="sr-only">{en ? 'Loading' : 'Cargando'}</span>
      </div>
    )
  }

  if (state.at === 'done') {
    return (
      <p role="status" className="flex min-h-[44px] items-center gap-2 text-sm font-medium text-green-700">
        <Check className="h-4 w-4" aria-hidden="true" />
        {en ? 'Done, you’re signed in.' : 'Listo, confirmamos que eres tú.'}
      </p>
    )
  }

  if (state.at === 'phone') {
    return (
      <form onSubmit={submitPhone} noValidate className="space-y-4">
        <ScreenHeading id={id} title={firstTitle} subtitle={subtitle} />
        <div>
          <label htmlFor={`${id}-phone`} className={LABEL}>
            {en ? 'Your WhatsApp number' : 'Tu número de WhatsApp'}
          </label>
          <PhoneInput
            id={`${id}-phone`}
            value={phone}
            onChange={setPhone}
            disabled={busy}
            aria-invalid={!!error}
            aria-describedby={describedBy}
          />
        </div>
        {errorLine}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? spinner : <MessageCircle className="h-4 w-4" aria-hidden="true" />}
          {en ? 'Send code by WhatsApp' : 'Enviar código por WhatsApp'}
        </button>
        {divider}
        <button type="button" onClick={() => switchTo('USE_EMAIL')} disabled={busy} className={SECONDARY}>
          <Mail className="h-4 w-4" aria-hidden="true" />
          {en ? 'Continue with email' : 'Continuar con correo'}
        </button>
      </form>
    )
  }

  if (state.at === 'email') {
    return (
      <form onSubmit={submitEmail} noValidate className="space-y-4">
        {heading(firstTitle)}
        <div>
          <label htmlFor={`${id}-email`} className={LABEL}>
            {en ? 'Your email' : 'Tu correo'}
          </label>
          <input
            id={`${id}-email`}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            aria-invalid={!!error}
            aria-describedby={describedBy}
            placeholder={en ? 'email@example.com' : 'correo@ejemplo.com'}
            className={INPUT}
          />
        </div>
        {errorLine}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? spinner : <Mail className="h-4 w-4" aria-hidden="true" />}
          {en ? 'Send code by email' : 'Enviar código por correo'}
        </button>
        {divider}
        <button type="button" onClick={() => switchTo('USE_WHATSAPP')} disabled={busy} className={SECONDARY}>
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          {en ? 'Continue with WhatsApp' : 'Continuar con WhatsApp'}
        </button>
      </form>
    )
  }

  const backToEntry = (via: SignInVia) => switchTo(via === 'whatsapp' ? 'USE_WHATSAPP' : 'USE_EMAIL')

  if (state.at === 'choose-client') {
    return (
      <div className="space-y-4">
        {heading(en ? 'Choose your profile' : 'Selecciona tu perfil')}
        <p className="text-sm text-warm-gray">
          {en ? 'We found several accounts with these details.' : 'Encontramos varias cuentas asociadas a este dato.'}
        </p>
        {errorLine}
        <ul className="space-y-2">
          {state.clients.map((c) => (
            <li key={c.Id}>
              <button
                type="button"
                onClick={() => run(() => advance({ type: 'CLIENT_CHOSEN', client: toSelectedClient(c) }))}
                disabled={busy}
                aria-describedby={describedBy}
                className="flex min-h-[44px] w-full flex-col items-start rounded-lg border border-gray-300 px-4 py-2.5 text-left transition-colors hover:border-gold disabled:opacity-60"
              >
                <span className="text-sm font-semibold text-dark">{c.displayName}</span>
                <span className="text-xs text-warm-gray">{c.Email || c.MobilePhone || '—'}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => backToEntry(state.via)} disabled={busy} className={LINK}>
          ← {state.via === 'whatsapp' ? (en ? 'Use another number' : 'Usar otro número') : en ? 'Use another email' : 'Usar otro correo'}
        </button>
      </div>
    )
  }

  if (state.at === 'register') {
    const viaWhatsApp = state.via === 'whatsapp'
    const emailRequired = emailRequiredFor(state)
    const emailDescribedBy = [emailRequired ? emailNeededId : '', describedBy ?? ''].filter(Boolean).join(' ') || undefined
    return (
      <form onSubmit={submitRegister} noValidate className="space-y-4">
        {heading(en ? 'Your details' : 'Tus datos')}
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-warm-gray">
          <span>
            {viaWhatsApp ? 'WhatsApp' : en ? 'Email' : 'Correo'}:{' '}
            <span className="font-semibold text-dark">{viaWhatsApp ? state.phone : state.email}</span>
          </span>
          <button type="button" onClick={() => backToEntry(state.via)} disabled={busy} className={LINK}>
            {en ? 'Change' : 'Cambiar'}
          </button>
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-first`} className={LABEL}>
              {en ? 'First name' : 'Nombre'}
            </label>
            <input
              id={`${id}-first`}
              autoComplete="given-name"
              required
              value={form.firstName}
              onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))}
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={describedBy}
              className={INPUT}
            />
          </div>
          <div>
            <label htmlFor={`${id}-last`} className={LABEL}>
              {en ? 'Last name' : 'Apellido'}
            </label>
            <input
              id={`${id}-last`}
              autoComplete="family-name"
              required
              value={form.lastName}
              onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))}
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={describedBy}
              className={INPUT}
            />
          </div>
        </div>
        {viaWhatsApp ? (
          <div>
            <label htmlFor={`${id}-reg-email`} className={LABEL}>
              {emailRequired ? (en ? 'Email' : 'Correo') : en ? 'Email (optional)' : 'Correo (opcional)'}
            </label>
            <input
              id={`${id}-reg-email`}
              type="email"
              inputMode="email"
              autoComplete="email"
              required={emailRequired}
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              disabled={busy}
              aria-invalid={emailRequired && !form.email.trim()}
              aria-describedby={emailDescribedBy}
              placeholder={en ? 'email@example.com' : 'correo@ejemplo.com'}
              className={INPUT}
            />
            {emailRequired && (
              <p id={emailNeededId} role="alert" className="mt-1 text-xs text-red-600">
                {en ? 'We need your email to create your account.' : 'Necesitamos tu correo para crear tu cuenta.'}
              </p>
            )}
          </div>
        ) : (
          <div>
            <label htmlFor={`${id}-reg-phone`} className={LABEL}>
              {en ? 'Your WhatsApp number' : 'Tu número de WhatsApp'}
            </label>
            <PhoneInput
              id={`${id}-reg-phone`}
              value={form.phone}
              onChange={(value) => setForm((f) => ({ ...f, phone: value }))}
              required
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={describedBy}
            />
          </div>
        )}
        {errorLine}
        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy && spinner}
          {en ? 'Continue' : 'Continuar'}
        </button>
      </form>
    )
  }

  if (state.at === 'confirm-identity') {
    // The account's name, shortened: "Ana P."
    const parts = state.client.clientName.split(/\s+/)
    const masked = `${parts[0]} ${(parts[1]?.[0] || '').toUpperCase()}.`.trim()
    // The double check sends a code to the typed email and one to the typed
    // WhatsApp: without a typed email there is no claim to offer.
    const claim = pending?.email && pending.phone ? pending : null
    const account = state.client
    const accountVia = state.via
    return (
      <div className="space-y-4">
        {heading(en ? 'There is already an account' : 'Ya existe una cuenta')}
        <p className="text-sm text-warm-gray">
          {en ? 'The email or phone you entered belongs to an account in the name of ' : 'El correo o teléfono que ingresaste pertenece a una cuenta a nombre de '}
          <span className="font-semibold text-dark">{masked}</span>
          {en ? ', not ' : ', no de '}
          <span className="font-semibold text-dark">{state.typedName}</span>.
        </p>
        {errorLine}
        {claim && (
          <button
            type="button"
            onClick={() =>
              run(() =>
                advance({
                  type: 'CLAIM_STARTED',
                  client: { clientId: account.clientId, clientName: account.clientName, email: claim.email, phone: claim.phone },
                })
              )
            }
            disabled={busy}
            aria-describedby={describedBy}
            className={PRIMARY}
          >
            {busy && spinner}
            {en ? 'It’s my account — update my details' : 'Es mi cuenta — actualizar mis datos'}
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            run(async () => {
              await advance({ type: 'CLIENT_CHOSEN', client: account })
              setPending(null)
            })
          }
          disabled={busy}
          aria-describedby={describedBy}
          className={SECONDARY}
        >
          {en ? `Continue as ${masked} without changes` : `Continuar como ${masked} sin cambios`}
        </button>
        <button
          type="button"
          onClick={() => {
            setPending(null)
            setForm((f) => ({ ...f, email: '', phone: '' }))
            if (accountVia === 'whatsapp') setPhone('')
            else setEmail('')
            backToEntry(accountVia)
          }}
          disabled={busy}
          className={`${LINK} w-full justify-center`}
        >
          {en ? 'Not me — use another email and phone' : 'No soy yo — usar otro correo y teléfono'}
        </button>
        {claim && (
          <p className="text-xs text-warm-gray">
            {en
              ? 'To update the details we will send a code to your email and another to your WhatsApp, so we know both are yours.'
              : 'Para actualizar los datos te enviaremos un código a tu correo y otro a tu WhatsApp — así confirmamos que ambos te pertenecen.'}
          </p>
        )}
      </div>
    )
  }

  // The code: a sign-in code, or one of the two of a claim.
  const via = state.at === 'code' ? state.via : state.stage
  const address = via === 'email' ? state.client.email : state.client.phone
  const step = state.at === 'claim-code' ? (state.stage === 'email' ? 1 : 2) : null
  const changeCode = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6)
    setCode(digits)
    if (digits.length === 6) verify(digits)
  }
  return (
    <form
      onSubmit={(ev) => {
        ev.preventDefault()
        if (code.length === 6) verify(code)
      }}
      noValidate
      className="space-y-4"
    >
      {heading(
        step
          ? en ? `Enter your code (step ${step} of 2)` : `Ingresa tu código (paso ${step} de 2)`
          : en ? 'Enter your code' : 'Ingresa tu código'
      )}
      <p className="text-sm text-warm-gray">
        {via === 'email'
          ? en ? 'We sent a 6-digit code to ' : 'Enviamos un código de 6 dígitos a '
          : en ? 'We sent a code by WhatsApp to ' : 'Enviamos un código por WhatsApp a '}
        <span className="font-semibold text-dark">{address}</span>
      </p>
      <div>
        <label htmlFor={`${id}-code`} className={LABEL}>
          {en ? '6-digit code' : 'Código de 6 dígitos'}
        </label>
        <input
          id={`${id}-code`}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => changeCode(e.target.value)}
          // Read-only, not disabled, while checking: the box keeps the focus,
          // so after a wrong code the next one is typed straight in.
          readOnly={busy}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          className={`${INPUT} text-center text-2xl font-bold tracking-[0.5em]`}
        />
      </div>
      {errorLine}
      {notice && (
        <p role="status" className="text-sm text-green-700">
          {notice}
        </p>
      )}
      <button type="submit" disabled={busy || code.length !== 6} className={PRIMARY}>
        {busy && spinner}
        {busy ? (en ? 'Checking…' : 'Verificando…') : en ? 'Confirm' : 'Confirmar'}
      </button>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" onClick={resend} disabled={busy} className={LINK}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {en ? 'Resend code' : 'Reenviar código'}
        </button>
        {state.at === 'code' ? (
          <button
            type="button"
            onClick={() => switchTo(via === 'whatsapp' ? 'USE_EMAIL' : 'USE_WHATSAPP')}
            disabled={busy}
            className={LINK}
          >
            {via === 'whatsapp' ? (en ? 'Use my email instead' : 'Usar mi correo') : en ? 'Use WhatsApp instead' : 'Usar WhatsApp'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setPending(null)
              switchTo('USE_WHATSAPP')
            }}
            disabled={busy}
            className={LINK}
          >
            {en ? 'Start over' : 'Empezar de nuevo'}
          </button>
        )}
      </div>
    </form>
  )
}
