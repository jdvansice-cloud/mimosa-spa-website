'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CONSENT_WORDING } from '@/lib/mailer/consent'

// The signed-in client's "yes" to offer emails (/api/consent): an unticked box
// at checkout and on the desk QR page, a switch in the portal that can also
// say no. The address is the one Mindbody has; the browser never sends one.
//
// Anything but a clear answer from the route (the table not there yet, the
// route failing, the network) renders nothing: the page works exactly as
// before and nothing waits on this.

type BrowserSource = 'signin' | 'portal' | 'desk_qr'

type View =
  | { at: 'nothing' }
  | { at: 'no_email' }
  | { at: 'asking'; on: boolean }
  | { at: 'done' }

const COPY = {
  es: {
    failed: 'No se pudo guardar. Inténtalo de nuevo.',
    noEmail: 'Agrega tu correo en tu perfil para recibir ofertas.',
    done: '¡Listo! Te enviaremos nuestras ofertas por correo.',
  },
  en: {
    failed: 'Could not save. Please try again.',
    noEmail: 'Add your email in your profile to receive offers.',
    done: "Done! We'll email you our offers.",
  },
} as const

interface MarketingOptInProps {
  source: BrowserSource
  locale: string
  /** On the wrapper, when there is something to show. */
  className?: string
}

export function MarketingOptIn({ source, locale, className }: MarketingOptInProps) {
  const lang = locale === 'en' ? 'en' : 'es'
  const copy = COPY[lang]
  const isSwitch = source === 'portal'
  const [view, setView] = useState<View>({ at: 'nothing' })
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/consent')
      .then(async (res) => {
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (res.status === 409 && data?.error === 'no_email') return setView({ at: 'no_email' })
        if (!res.ok) return
        if (data?.status === 'yes') {
          // Already yes: checkout shows nothing, the desk page says so, the portal shows the switch on.
          setView(isSwitch ? { at: 'asking', on: true } : source === 'desk_qr' ? { at: 'done' } : { at: 'nothing' })
        } else if (data?.status === 'no' || data?.status === null) {
          setView({ at: 'asking', on: false })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isSwitch, source])

  const save = async (status: 'yes' | 'no') => {
    if (saving) return
    setSaving(true)
    setSaveFailed(false)
    setView({ at: 'asking', on: status === 'yes' })
    try {
      const res = await fetch('/api/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, source, locale: lang }),
      })
      if (res.status === 409) {
        const data = await res.json().catch(() => null)
        if (data?.error === 'no_email') {
          setView({ at: 'no_email' })
          return
        }
      }
      if (!res.ok) throw new Error('not saved')
      // The box says yes once; the switch stays to be turned off again.
      if (!isSwitch && status === 'yes') setView({ at: 'done' })
    } catch {
      setView({ at: 'asking', on: status !== 'yes' })
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  if (view.at === 'nothing') return null

  if (view.at === 'no_email') {
    return (
      <p className={`text-xs text-warm-gray ${className ?? ''}`}>
        {isSwitch ? (
          copy.noEmail
        ) : (
          <Link href={`/${locale}/portal/profile`} className="font-medium text-gold-700 underline-offset-2 hover:underline">
            {copy.noEmail}
          </Link>
        )}
      </p>
    )
  }

  if (view.at === 'done') {
    return (
      <p role="status" className={`text-sm text-dark ${className ?? ''}`}>
        {copy.done}
      </p>
    )
  }

  const failedLine = saveFailed && (
    <p role="alert" className="mt-1 text-xs text-red-600">
      {copy.failed}
    </p>
  )

  if (isSwitch) {
    return (
      <div className={className}>
        <button
          type="button"
          role="switch"
          aria-checked={view.on}
          disabled={saving}
          onClick={() => save(view.on ? 'no' : 'yes')}
          className="flex min-h-[44px] w-full items-center justify-between gap-4 text-left disabled:opacity-60"
        >
          <span className="text-sm text-dark">{CONSENT_WORDING[lang]}</span>
          <span
            aria-hidden
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              view.on ? 'bg-gold' : 'bg-gray-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                view.on ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
        {failedLine}
      </div>
    )
  }

  return (
    <div className={className}>
      <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-dark">
        <input
          type="checkbox"
          className="h-4 w-4 shrink-0"
          checked={view.on}
          disabled={saving}
          onChange={(e) => {
            if (e.target.checked) void save('yes')
          }}
        />
        {CONSENT_WORDING[lang]}
      </label>
      {failedLine}
    </div>
  )
}
