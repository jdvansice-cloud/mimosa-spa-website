import { LegalPage } from '@/components/legal/LegalPage'
import { LEGAL_CANCELLATION, getCancellationDoc } from '@/content/legal'
import { FEATURES } from '@/lib/nav'
import { buildPageMetadata } from '@/lib/seo'

export const revalidate = 86400

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  const doc = LEGAL_CANCELLATION[locale === 'en' ? 'en' : 'es']
  return buildPageMetadata({
    locale,
    path: '/politica-de-cancelacion',
    title: doc.title,
    description: doc.intro,
  })
}

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  return <LegalPage doc={getCancellationDoc(locale, FEATURES.bookingPanel)} />
}
