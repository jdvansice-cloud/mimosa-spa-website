'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { PromotionCard } from './PromotionCard'
import { FEATURES, GIFT_CARDS_PATH } from '@/lib/nav'
import type { Promotion } from '@/types'

export function PromotionsList() {
  const t = useTranslations('promotions')
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [isLoading, setIsLoading] = useState(true)
  // Gifting a promotion needs the shop, the bag and treatment cards all on.
  const [canGift, setCanGift] = useState(false)

  useEffect(() => {
    if (!FEATURES.giftShop || !FEATURES.bag) return
    fetch('/api/giftcards/catalog')
      .then((r) => r.json())
      .then((data) => setCanGift(data?.shopEnabled === true && data?.treatmentCards === true))
      .catch(() => setCanGift(false))
  }, [])

  useEffect(() => {
    async function fetchPromotions() {
      try {
        const response = await fetch('/api/promotions?active=true')
        const data = await response.json()
        if (response.ok && data.data) {
          setPromotions(data.data)
        }
      } catch (error) {
        console.error('Error fetching promotions:', error)
      } finally {
        setIsLoading(false)
      }
    }

    fetchPromotions()
  }, [])

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-8 w-8 text-gold animate-spin" />
      </div>
    )
  }

  if (promotions.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-warm-gray">{t('noPromotions')}</p>
      </div>
    )
  }

  return (
    <div className="flex justify-center">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 max-w-5xl">
        {promotions.map((promotion) => (
          <PromotionCard
            key={promotion.id}
            promotion={promotion}
            defaultOpen
            giftHref={canGift && promotion.price > 0 ? `${GIFT_CARDS_PATH}?regalar=${promotion.id}` : null}
          />
        ))}
      </div>
    </div>
  )
}
