'use client'

import { useCallback, useState } from 'react'
import { SignIn } from '@/components/signin/SignIn'
import { MarketingOptIn } from './MarketingOptIn'

// The page the reception QR code opens, on the client's own phone: they sign
// in (WhatsApp code; an open session is reused), then tick the box themselves.
// Staff never tick it for them.

export function DeskOptIn({ locale }: { locale: string }) {
  const en = locale === 'en'
  const [signedIn, setSignedIn] = useState(false)
  const onSignedIn = useCallback(() => setSignedIn(true), [])

  if (!signedIn) {
    return (
      <SignIn
        locale={locale}
        subtitle={
          en
            ? 'We’ll send you a code on WhatsApp to confirm it’s you.'
            : 'Te enviamos un código por WhatsApp para confirmar que eres tú.'
        }
        onSignedIn={onSignedIn}
      />
    )
  }
  return <MarketingOptIn source="desk_qr" locale={locale} />
}
