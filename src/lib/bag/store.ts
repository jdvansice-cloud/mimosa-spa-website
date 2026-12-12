'use client'

import { create } from 'zustand'
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware'
import { sessionPrice } from './appointmentPrice'
import { bagOpenMeta } from '@/lib/bookingPanel/funnelMeta'
import { FEATURES } from '@/lib/nav'
import { track } from '@/lib/track'
import type { DeliveryMethod } from '@/lib/giftshop/delivery'
import type { TreatmentSelection } from '@/lib/giftshop/treatmentCard'

/**
 * Site-wide bag ("Bolsa"): one booking session (the widget's configured
 * services + slot) plus any number of gift cards. Services are slot-held —
 * they enter the bag WITH their time; availability is revalidated at
 * checkout and again at booking (proposal §4: the Equinox pattern).
 *
 * localStorage with a 24h TTL. Never stores PII — only selections.
 */

export interface BagService {
  sessionTypeId: number
  name: string
  /** Display price in cents, tax-EXCLUSIVE (matches the widget's menu prices). */
  priceCents: number
  durationMinutes?: number
  isAddon?: boolean
}

export interface BagSession {
  locationId: number
  locationName: string
  services: BagService[]
  staffId?: number
  staffRequested?: boolean
  staffName?: string
  /** Panama local, no offset — widget convention. */
  startDateTime: string
  /** The promotion this appointment was booked under (booking panel); absent on older bags. */
  promotionId?: string
  /** Promotion name and its treatment ids, for display only. */
  promotionName?: string
  promoServiceIds?: number[]
  /**
   * The promotion's flat price for its treatments, tax-exclusive, in cents
   * (display only: a promotion is paid at the spa). Absent on bags saved
   * before it was kept: those total as the sum of their services.
   */
  promotionPriceCents?: number
  /**
   * The days the promotion may be booked on (getDay() numbers, 0 = Sunday), so
   * the bag's "Cambiar" offers only those. Absent: any day (and on older bags).
   */
  promotionWeekdays?: number[]
  /**
   * A couples appointment (two people side by side, paid at the spa): the
   * companion's treatment, kept apart from `services` (the booker's) so two
   * equal treatments are never merged. The companion's NAME is never kept here
   * (it is typed at checkout, never saved in the browser). Absent on single
   * appointments and on bags saved before couples existed.
   */
  couples?: { companionService: BagService; companionAddon?: BagService }
}

export interface BagGiftCard {
  key: string
  /** The catalogue card bought; absent on a treatment card, which has no catalogue item. */
  catalogItemId?: string
  /** A treatment card: what the buyer put on it. The server prices it again at checkout. */
  selection?: TreatmentSelection
  /** A treatment card's treatments, for display only (quantity as repetition). */
  treatmentNames?: string[]
  /** A treatment card's ITBMS, for display only; already inside amountCents. */
  itbmsCents?: number
  name: string
  /** Face value in cents (monetary cards — untaxed). */
  amountCents: number
  /** Cards worth more than they cost: the card's value (amountCents is what is paid). */
  faceValueCents?: number
  /** Kept only so bags saved before Dec 2026 still load; no longer shown. */
  discountPercent?: number
  recipientName?: string
  recipientEmail?: string
  /** Recipient WhatsApp number, used when deliveryMethod is 'whatsapp'. */
  recipientPhone?: string
  /** How the card reaches the recipient (v1 items are migrated to email/self). */
  deliveryMethod: DeliveryMethod
  /** The spa (gift_card_serial_config id) where a 'pickup' card is collected. The server checks it again. */
  gcPickupConfigId?: string
  /** That spa's name, for the bag's own line only (never sent to checkout). */
  gcPickupName?: string
  /** Card design chosen on the personalize step. */
  designSlug?: string
  message?: string
  /** "De parte de": the name the card says it is from (optional). */
  fromName?: string
  deliveryDate?: string
}

interface BagState {
  session: BagSession | null
  giftCards: BagGiftCard[]
  isOpen: boolean
  savedAt: number | null
  setSession: (session: BagSession) => void
  clearSession: () => void
  addGiftCard: (gc: Omit<BagGiftCard, 'key'>) => void
  removeGiftCard: (key: string) => void
  clearBag: () => void
  openBag: () => void
  closeBag: () => void
}

const BAG_TTL_HOURS = 24

const expiringLocalStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined') return null
    const raw = window.localStorage.getItem(name)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw)
      const savedAt = parsed?.state?.savedAt
      if (typeof savedAt === 'number' && Date.now() - savedAt > BAG_TTL_HOURS * 3600_000) {
        window.localStorage.removeItem(name)
        return null
      }
    } catch {
      return null
    }
    return raw
  },
  setItem: (name, value) => window.localStorage.setItem(name, value),
  removeItem: (name) => window.localStorage.removeItem(name),
}

export const useBagStore = create<BagState>()(
  persist(
    (set) => ({
      session: null,
      giftCards: [],
      isOpen: false,
      savedAt: null,

      setSession: (session) => set({ session, savedAt: Date.now() }),
      clearSession: () => set({ session: null, savedAt: Date.now() }),
      addGiftCard: (gc) =>
        set((s) => ({
          giftCards: [...s.giftCards, { ...gc, key: crypto.randomUUID() }],
          savedAt: Date.now(),
        })),
      removeGiftCard: (key) =>
        set((s) => ({
          giftCards: s.giftCards.filter((g) => g.key !== key),
          savedAt: Date.now(),
        })),
      clearBag: () => set({ session: null, giftCards: [], savedAt: Date.now() }),
      openBag: () => {
        const { session, giftCards } = useBagStore.getState()
        track('bag_open', {
          meta: bagOpenMeta(session, giftCards.length, bagDisplayTotals({ session, giftCards }).totalCents),
        })
        set({ isOpen: true })
      },
      closeBag: () => set({ isOpen: false }),
    }),
    {
      name: 'mimosa-bag',
      version: 2,
      // v1 gift cards had no delivery choice: infer it from the recipient email.
      migrate: (persisted: unknown, version: number) => {
        const p = (persisted ?? {}) as { giftCards?: Array<Record<string, unknown>> }
        if (version < 2 && Array.isArray(p.giftCards)) {
          p.giftCards = p.giftCards.map((g) => ({
            ...g,
            deliveryMethod: g.deliveryMethod ?? (g.recipientEmail ? 'email' : 'self'),
          }))
        }
        return p as never
      },
      storage: createJSONStorage(() => expiringLocalStorage),
      partialize: (s) => ({
        session: s.session,
        giftCards: s.giftCards,
        savedAt: s.savedAt,
      }),
    }
  )
)

/**
 * What the bag counts. With the booking panel an appointment is one item (one
 * visit, a promotion of five treatments included), plus the gift cards.
 * Without it each service counts, as the live site has always shown.
 */
export function bagCount(s: Pick<BagState, 'session' | 'giftCards'>, panel: boolean): number {
  const services = s.session?.services.length ?? 0
  return (panel ? Math.min(1, services) : services) + s.giftCards.length
}

export const selectBagCount = (s: Pick<BagState, 'session' | 'giftCards'>): number =>
  bagCount(s, FEATURES.bookingPanel)

/** Client-side display totals (cents). Server totals are authoritative at checkout. */
export function bagDisplayTotals(s: Pick<BagState, 'session' | 'giftCards'>) {
  // A promotion's treatments at its price (sessionPrice); without one, the sum of the services.
  const servicesNet = s.session ? sessionPrice(s.session).subtotalCents : 0
  const itbms = Math.round(servicesNet * 0.07)
  const giftCards = s.giftCards.reduce((sum, g) => sum + g.amountCents, 0)
  return {
    servicesNetCents: servicesNet,
    itbmsCents: itbms,
    giftCardsCents: giftCards,
    totalCents: servicesNet + itbms + giftCards,
  }
}
