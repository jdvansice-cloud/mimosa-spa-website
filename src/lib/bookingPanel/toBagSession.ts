import type { BagSession, BagService } from '@/lib/bag/store'
import { normalizeWeekdays } from '@/lib/promotions/visibility'
import type { PanelChoice, PanelTreatment } from './types'

const toService = (t: PanelTreatment): BagService => ({
  sessionTypeId: t.id,
  name: t.name,
  priceCents: t.priceCents,
  durationMinutes: t.durationMinutes,
  isAddon: t.isAddon,
})

/**
 * The panel's choice as the bag's appointment. For "El mejor horario" the first
 * therapist free at that time is recorded, but not as requested.
 */
export function toBagSession(c: PanelChoice, slotStaffIds: number[]): BagSession {
  if (c.couples) {
    // Two therapists from the team: none is asked for, none is recorded.
    return {
      locationId: c.location.id,
      locationName: c.location.name,
      services: [toService(c.treatments[0]), ...c.addons.slice(0, 1).map(toService)],
      couples: {
        companionService: toService(c.couples.companion),
        ...(c.couples.companionAddon ? { companionAddon: toService(c.couples.companionAddon) } : {}),
      },
      staffRequested: false,
      startDateTime: `${c.date}T${c.time}:00`,
    }
  }
  const requested = c.staff !== null
  return {
    locationId: c.location.id,
    locationName: c.location.name,
    services: [...c.treatments, ...c.addons].map(toService),
    staffId: requested ? c.staff!.id : slotStaffIds[0],
    staffRequested: requested,
    staffName: requested ? c.staff!.name : undefined,
    startDateTime: `${c.date}T${c.time}:00`,
    ...(c.promotion
      ? {
          promotionId: c.promotion.id,
          promotionName: c.promotion.name,
          promoServiceIds: c.promotion.serviceIds,
          ...(c.promotion.priceCents !== undefined ? { promotionPriceCents: c.promotion.priceCents } : {}),
          ...(c.promotion.weekdays?.length ? { promotionWeekdays: c.promotion.weekdays } : {}),
        }
      : {}),
  }
}

/**
 * The bag's appointment back as a panel choice, to reopen the panel on it. Bags
 * saved before the panel existed lack durations and promotion fields: durations
 * read as 0 and there is no promotion.
 */
export function fromBagSession(s: BagSession): {
  choice: Omit<PanelChoice, 'date' | 'time'>
  date: string
  time: string
} {
  const toTreatment = (x: BagService): PanelTreatment => ({
    id: x.sessionTypeId,
    name: x.name,
    durationMinutes: x.durationMinutes ?? 0,
    priceCents: x.priceCents,
    isAddon: !!x.isAddon,
  })
  const choice: Omit<PanelChoice, 'date' | 'time'> = {
    location: { id: s.locationId, name: s.locationName },
    treatments: s.services.filter((x) => !x.isAddon).map(toTreatment),
    addons: s.services.filter((x) => x.isAddon).map(toTreatment),
    staff:
      s.staffRequested && s.staffId !== undefined
        ? { id: s.staffId, name: s.staffName ?? '', imageUrl: null }
        : null,
  }
  if (s.couples) {
    choice.couples = {
      companion: toTreatment(s.couples.companionService),
      ...(s.couples.companionAddon ? { companionAddon: toTreatment(s.couples.companionAddon) } : {}),
    }
    choice.staff = null
  }
  if (s.promotionId) {
    const weekdays = normalizeWeekdays(s.promotionWeekdays)
    choice.promotion = {
      id: s.promotionId,
      name: s.promotionName ?? '',
      serviceIds: s.promoServiceIds ?? [],
      ...(s.promotionPriceCents !== undefined ? { priceCents: s.promotionPriceCents } : {}),
      ...(weekdays ? { weekdays } : {}),
    }
  }
  return { choice, date: s.startDateTime.slice(0, 10), time: s.startDateTime.slice(11, 16) }
}

/** True once the appointment's start (Panama time, UTC-5 all year) has come. */
export function appointmentIsPast(session: Pick<BagSession, 'startDateTime'>, now: Date): boolean {
  return new Date(`${session.startDateTime}-05:00`).getTime() <= now.getTime()
}

/**
 * Checkout's clock for appointmentIsPast: `tick` every minute, only while the
 * panel's checkout is showing (`on`). Off, nothing runs, so the checkout as it
 * is without the panel is not drawn again every minute. Returns how to stop it.
 */
export function appointmentClock(on: boolean, tick: () => void): (() => void) | undefined {
  if (!on) return undefined
  const timer = setInterval(tick, 60_000)
  return () => clearInterval(timer)
}
