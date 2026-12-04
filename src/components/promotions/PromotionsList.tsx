'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { PromotionCard } from './PromotionCard'
import { FEATURES, GIFT_SHOP_PATH } from '@/lib/nav'
import type { Promotion } from '@/types'
import { promotionGiftableToday } from '@/lib/giftshop/treatmentCard'
import { panamaToday } from '@/lib/giftshop/treatmentOptions'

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

  // The builder's own rule: a promotion not started yet (it is listed until it
  // ends) gets no link to a builder that could not offer it.
  const today = panamaToday()

  return (
    <div className="flex justify-center">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 max-w-5xl">
        {promotions.map((promotion) => (
          <PromotionCard
            key={promotion.id}
            promotion={promotion}
            defaultOpen
            giftHref={canGift && promotionGiftableToday(promotion, today) ? `${GIFT_SHOP_PATH}?regalar=${promotion.id}` : null}
          />
        ))}
      </div>
    </div>
  )
}
