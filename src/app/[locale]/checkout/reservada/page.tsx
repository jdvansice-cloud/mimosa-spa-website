import { notFound } from 'next/navigation'
import { FEATURES } from '@/lib/nav'
import { BookedSummary } from '@/components/checkout/BookedSummary'

export const metadata = { robots: { index: false, follow: false } }

// The confirmation of an appointment booked at checkout to be paid at the spa.
// What was booked lives only in this tab (sessionStorage 'mimosa-booked',
// written by checkout): nothing about it is read from the server here.
export default async function CheckoutReservadaPage({
  params,
}: {
  params: Promise<{ locale: string }>
}) {
  const { locale } = await params
  if (!FEATURES.bookingPanel) notFound()

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-cream px-4 py-16">
      <BookedSummary locale={locale} variant="page" />
    </div>
  )
}
