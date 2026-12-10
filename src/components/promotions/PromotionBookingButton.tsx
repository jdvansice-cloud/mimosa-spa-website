'use client'

import { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePortalStore, selectIsAuthenticated } from '@/lib/portal/store'
import { useBookingStore } from '@/lib/booking/store'
import { loadPromotionForPanel } from '@/lib/bookingPanel/entryOptions'
import { useBookingPanel } from '@/lib/bookingPanel/store'
import { FEATURES } from '@/lib/nav'
import { isPromoBookableOnline } from '@/lib/promotions/quantities'
import { getLocalizedContent } from '@/lib/utils'
import type { Promotion } from '@/types'
import type { PromotionWithServices } from '@/types/booking'
import { Button } from '@/components/ui'
import { WhatsAppBookingLink } from '@/components/shared/WhatsAppBookingLink'

interface PromotionBookingButtonProps {
  promotion: Promotion
  locale: string
  label: string
  className?: string
}

export function PromotionBookingButton({ promotion, locale, label, className }: PromotionBookingButtonProps) {
  const router = useRouter()
  const t = useTranslations('promotions')
  const isAuthenticated = usePortalStore(selectIsAuthenticated)
  const mindbodyClientId = usePortalStore(state => state.mindbodyClientId)
  const { loadPromotion, reset, setStep } = useBookingStore()
  const [isLoading, setIsLoading] = useState(false)
  // Booking panel: the promotion couldn't be opened in the panel; WhatsApp takes it.
  const [panelFailed, setPanelFailed] = useState(false)

  // Booking panel: promotion mode over this page, no sign-in first (it comes
  // at checkout). Paid at the spa only, which checkout's payment choice says.
  const openInPanel = useCallback(async () => {
    setIsLoading(true)
    const loaded = await loadPromotionForPanel(promotion.id, locale)
    setIsLoading(false)
    if (loaded) useBookingPanel.getState().open({ promotion: loaded, entry: 'promotion' })
    else setPanelFailed(true)
  }, [promotion.id, locale])

  const handleClick = useCallback(async () => {
    if (FEATURES.bookingPanel) {
      await openInPanel()
      return
    }
    setIsLoading(true)

    try {
      // Fetch promotion with Mindbody services
      const response = await fetch(`/api/promotions/${promotion.id}/with-services`)

      if (!response.ok) {
        console.error('Failed to fetch promotion services')
        // Fallback: just navigate to booking page
        if (isAuthenticated && mindbodyClientId) {
          router.push(`/${locale}/reservar`)
        } else {
          const redirectUrl = encodeURIComponent(`/${locale}/reservar`)
          router.push(`/${locale}/portal/login?redirect=${redirectUrl}`)
        }
        return
      }

      const { data: promotionWithServices } = await response.json() as { data: PromotionWithServices }

      if (isAuthenticated && mindbodyClientId) {
        // User is logged in - reset booking state, load promotion, and go to location step
        reset()
        loadPromotion(promotionWithServices)
        // loadPromotion sets step to 'addons', but we need location first if services are loaded
        // The services are loaded from the promotion, so user needs to select location next
        setStep('location')
        router.push(`/${locale}/reservar?promotionId=${promotion.id}`)
      } else {
        // User is not logged in - store promotion ID in redirect and go to login
        const redirectUrl = encodeURIComponent(`/${locale}/reservar?promotionId=${promotion.id}`)
        router.push(`/${locale}/portal/login?redirect=${redirectUrl}`)
      }
    } catch (error) {
      console.error('Error loading promotion:', error)
      // Fallback: just navigate to booking page
      if (isAuthenticated && mindbodyClientId) {
        router.push(`/${locale}/reservar`)
      } else {
        const redirectUrl = encodeURIComponent(`/${locale}/reservar`)
        router.push(`/${locale}/portal/login?redirect=${redirectUrl}`)
      }
    } finally {
      setIsLoading(false)
    }
  }, [promotion.id, isAuthenticated, mindbodyClientId, locale, router, reset, loadPromotion, setStep, openInPanel])

  // A promotion with more than one of the same treatment is for more than
  // one person; the widget books one. Reception books it over WhatsApp.
  if (!isPromoBookableOnline(promotion)) {
    return (
      <WhatsAppBookingLink
        message={t('whatsappMessage', { title: getLocalizedContent(promotion, 'title', locale) })}
        cta="promotion_card"
        className={className}
      />
    )
  }

  // The panel couldn't take it (Mindbody didn't answer, the promotion changed): book it by WhatsApp.
  if (FEATURES.bookingPanel && panelFailed) {
    return (
      <div className={className}>
        <p role="status" className="mb-2 text-center text-xs text-warm-gray">
          {locale === 'en'
            ? 'We couldn’t open online booking for this promotion.'
            : 'No pudimos abrir la reserva en línea de esta promoción.'}
        </p>
        <WhatsAppBookingLink
          message={t('whatsappMessage', { title: getLocalizedContent(promotion, 'title', locale) })}
          cta="promotion_card"
          className="w-full"
        />
      </div>
    )
  }

  return (
    <Button
      onClick={handleClick}
      disabled={isLoading}
      className={className}
      size="sm"
    >
      {isLoading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin mr-2" />
          Cargando...
        </>
      ) : (
        label
      )}
    </Button>
  )
}
