import { getServerSettings } from '@/lib/settings'
import { unsubscribeByToken } from '@/lib/mailer/unsubscribeToken'
import { getWhatsAppUrl } from '@/lib/utils'

// The token is per request: never cached, never indexed.
export const dynamic = 'force-dynamic'
export const metadata = { robots: { index: false, follow: false } }

const COPY = {
  es: {
    done: 'Te diste de baja. No te enviaremos más ofertas por correo.',
    invalid: 'Este enlace no es válido.',
    help: 'Si quieres darte de baja, escríbenos por WhatsApp y lo hacemos por ti.',
    failed: 'No pudimos guardar tu baja. Inténtalo de nuevo o escríbenos por WhatsApp.',
    cta: 'Escribir por WhatsApp',
  },
  en: {
    done: "You're unsubscribed. We won't email you offers again.",
    invalid: 'This link is not valid.',
    help: 'If you want to unsubscribe, message us on WhatsApp and we will do it for you.',
    failed: 'We could not save your request. Please try again or message us on WhatsApp.',
    cta: 'Message us on WhatsApp',
  },
} as const

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ t?: string | string[] }>
}) {
  const { locale } = await params
  const { t } = await searchParams
  const copy = COPY[locale === 'en' ? 'en' : 'es']
  const token = Array.isArray(t) ? t[0] : t

  let state: 'done' | 'invalid' | 'failed'
  try {
    state = await unsubscribeByToken(token)
  } catch {
    console.error('[mailer] unsubscribe page: could not save')
    state = 'failed'
  }

  const settings = state === 'done' ? null : await getServerSettings()

  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="font-serif text-2xl text-ink">{state === 'failed' ? copy.failed : copy[state]}</h1>
      {settings && (
        <>
          {state === 'invalid' && <p className="mt-4 text-ink/70">{copy.help}</p>}
          <a
            href={getWhatsAppUrl(settings.whatsapp_number)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-6 inline-block underline"
          >
            {copy.cta}
          </a>
        </>
      )}
    </main>
  )
}
