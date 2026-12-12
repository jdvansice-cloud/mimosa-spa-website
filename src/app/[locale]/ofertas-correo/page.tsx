import { DeskOptIn } from '@/components/consent/DeskOptIn'

// The reception QR code's page: a client says yes to offer emails on their own
// phone. Not for search engines.
export const metadata = { robots: { index: false, follow: false } }

export default async function OfertasCorreoPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const en = locale === 'en'

  return (
    <div className="min-h-[70vh] bg-cream px-4 py-10">
      <div className="mx-auto max-w-md">
        <h1 className="mb-6 text-center text-3xl font-display font-semibold text-dark">
          {en ? 'Mimosa offers by email' : 'Ofertas de Mimosa por correo'}
        </h1>
        <div className="rounded-2xl bg-white p-6 shadow-card">
          <DeskOptIn locale={locale} />
        </div>
      </div>
    </div>
  )
}
