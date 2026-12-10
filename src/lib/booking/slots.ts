// The free-time rule of the booking page, as pure functions: what Mindbody's
// schedule says (working hours minus appointments and blocks) becomes free
// blocks, and free blocks become 30-minute slots that fit a treatment.
// The availability route and the homepage "next free time" lookup both use it.
//
// Time-zone quirk, kept on purpose: Mindbody local times (no offset) are parsed
// as server-local, and Panama "now" is computed by shifting the server clock.
// Vercel runs in UTC, which is what this was written against.
import type { getScheduleItems } from '@/lib/booking/mindbody'

export type TimeBlock = { start: Date; end: Date }

export type ScheduleStaff = Awaited<ReturnType<typeof getScheduleItems>>[number]

export interface FreeItem {
  Id: number
  StartDateTime: string
  EndDateTime: string
  Staff: { Id: number; FirstName: string; LastName: string }
  Location: { Id: number; Name: string }
  SessionType: { Id: number; Name: string }
}

export interface StaffDebug {
  name: string
  id: number
  workingHours: string[]
  appointments: string[]
  freeBlocks: string[]
}

export interface SlotDay {
  date: string
  displayDate: string
  hasAvailability: true
  slotsCount: number
  slots: { time: string; displayTime: string; available: true; availableStaffIds: number[] }[]
}

// Build blocked periods AND free blocks from schedule items in one pass
export function freeItemsFromSchedule(
  scheduleItems: ScheduleStaff[],
  o: { locationId: number; firstServiceId: number; trackResources: boolean },
  // Optional accumulators filled as the loop goes: if a later staff record throws,
  // the caller still holds what the earlier staff produced (as the route always did).
  acc?: { items: FreeItem[]; staffBlockedPeriods: Map<number, TimeBlock[]>; resourceBusyPeriods: Map<number, TimeBlock[]> }
): {
  items: FreeItem[]
  staffBlockedPeriods: Map<number, TimeBlock[]>
  resourceBusyPeriods: Map<number, TimeBlock[]>
  staffDebug: StaffDebug[]
} {
  const items: FreeItem[] = acc?.items ?? []
  const staffBlockedPeriods = acc?.staffBlockedPeriods ?? new Map<number, TimeBlock[]>()

  // Resource-aware (Phase 1A): per-resource busy periods extracted from
  // Appointments[].Resources[] returned by scheduleitems. Legacy appointments
  // booked without ResourceIds have empty Resources arrays and won't
  // contribute here — a known transition-period gap, see PRD §6.1.
  const resourceBusyPeriods = acc?.resourceBusyPeriods ?? new Map<number, TimeBlock[]>()

  // Debug: per-staff info for the route's response
  const staffDebug: StaffDebug[] = []

  for (const staff of scheduleItems) {
    const blockedPeriods: TimeBlock[] = []
    const debugAppts: string[] = []

    // Get unavailable periods (like "Reparaciones")
    if (staff.Unavailabilities && staff.Unavailabilities.length > 0) {
      for (const unavail of staff.Unavailabilities) {
        if (unavail.StartDateTime && unavail.EndDateTime) {
          blockedPeriods.push({
            start: new Date(unavail.StartDateTime),
            end: new Date(unavail.EndDateTime),
          })
          debugAppts.push(`[BLOCKED] ${unavail.StartDateTime} - ${unavail.EndDateTime}`)
        }
      }
    }

    // Get existing appointments
    if (staff.Appointments && staff.Appointments.length > 0) {
      for (const appt of staff.Appointments) {
        if (appt.StartDateTime && appt.EndDateTime && appt.Status !== 'Cancelled') {
          const apptStart = new Date(appt.StartDateTime)
          const apptEnd = new Date(appt.EndDateTime)
          blockedPeriods.push({ start: apptStart, end: apptEnd })
          debugAppts.push(`[APPT] ${appt.StartDateTime} - ${appt.EndDateTime}`)
          // Resource-aware (Phase 1A): also record which resources this
          // appointment occupies. Empty/missing Resources[] is silently
          // ignored — legacy roomless appointments.
          if (o.trackResources && Array.isArray(appt.Resources)) {
            for (const r of appt.Resources) {
              if (typeof r?.Id !== 'number') continue
              let periods = resourceBusyPeriods.get(r.Id)
              if (!periods) {
                periods = []
                resourceBusyPeriods.set(r.Id, periods)
              }
              periods.push({ start: apptStart, end: apptEnd })
            }
          }
        }
      }
    }

    if (blockedPeriods.length > 0) {
      staffBlockedPeriods.set(staff.Id, blockedPeriods)
    }

    const debugWorkingHours: string[] = []
    const debugFreeBlocks: string[] = []

    // Build availability: take working hours and subtract blocked periods
    if (staff.Availabilities && staff.Availabilities.length > 0) {
      for (const avail of staff.Availabilities) {
        if (!avail.StartDateTime || !avail.EndDateTime) continue

        const availStart = new Date(avail.StartDateTime)
        // Prefer BookableEndDateTime if it is valid and after StartDateTime.
        // Mindbody sometimes returns a sentinel value (e.g. "0001-01-01T00:00:00")
        // for BookableEndDateTime when the field isn't applicable; using that
        // as the end would produce a negative-duration block that wipes out all
        // effective slots via subtractBlockedPeriods.
        const bookableEndCandidate = avail.BookableEndDateTime ? new Date(avail.BookableEndDateTime) : null
        const availEnd = (bookableEndCandidate && !isNaN(bookableEndCandidate.getTime()) && bookableEndCandidate > availStart)
          ? bookableEndCandidate
          : new Date(avail.EndDateTime)
        const effectiveEndLabel = (bookableEndCandidate && !isNaN(bookableEndCandidate.getTime()) && bookableEndCandidate > availStart)
          ? avail.BookableEndDateTime!
          : avail.EndDateTime
        debugWorkingHours.push(`${avail.StartDateTime} - ${effectiveEndLabel}`)

        // Subtract blocked periods from this availability block
        const effectiveBlocks = subtractBlockedPeriods(
          { start: availStart, end: availEnd },
          blockedPeriods
        )

        for (const block of effectiveBlocks) {
          const blockMinutes = Math.round((block.end.getTime() - block.start.getTime()) / 60000)
          debugFreeBlocks.push(`${block.start.toISOString()} - ${block.end.toISOString()} (${blockMinutes} min)`)

          items.push({
            Id: avail.Id || 0,
            StartDateTime: block.start.toISOString(),
            EndDateTime: block.end.toISOString(),
            Staff: {
              Id: staff.Id,
              FirstName: staff.FirstName,
              LastName: staff.LastName,
            },
            Location: {
              Id: o.locationId,
              Name: 'Location',
            },
            SessionType: {
              Id: o.firstServiceId,
              Name: 'Service',
            },
          })
        }
      }
    }

    staffDebug.push({
      name: `${staff.FirstName} ${staff.LastName}`,
      id: staff.Id,
      workingHours: debugWorkingHours,
      appointments: debugAppts,
      freeBlocks: debugFreeBlocks,
    })
  }

  return { items, staffBlockedPeriods, resourceBusyPeriods, staffDebug }
}

// Group free blocks by date and staff, then cut them into 30-minute slots that
// fit the whole duration. With `rooms`, a slot also needs one eligible room free.
export function slotDaysFromItems(
  items: FreeItem[],
  o: {
    durationMinutes: number
    now: Date
    rooms?: { eligible: Set<number>; busy: Map<number, TimeBlock[]> }
  }
): SlotDay[] {
  const duration = o.durationMinutes

  // Group availability by date -> staff -> time blocks
  // We need to find continuous time blocks for each staff member
  const staffAvailabilityByDate = new Map<string, Map<number, {
    staffId: number
    staffName: string
    blocks: TimeBlock[]
  }>>()

  for (const item of items) {
    if (!item.StartDateTime || !item.EndDateTime || !item.Staff) {
      continue
    }

    const startDT = new Date(item.StartDateTime)
    const endDT = new Date(item.EndDateTime)

    if (isNaN(startDT.getTime()) || isNaN(endDT.getTime())) {
      continue
    }

    const dateKey = startDT.toISOString().split('T')[0]

    if (!staffAvailabilityByDate.has(dateKey)) {
      staffAvailabilityByDate.set(dateKey, new Map())
    }

    const staffMap = staffAvailabilityByDate.get(dateKey)!

    if (!staffMap.has(item.Staff.Id)) {
      staffMap.set(item.Staff.Id, {
        staffId: item.Staff.Id,
        staffName: `${item.Staff.FirstName} ${item.Staff.LastName}`,
        blocks: []
      })
    }

    staffMap.get(item.Staff.Id)!.blocks.push({
      start: startDT,
      end: endDT
    })
  }

  // Process each date to generate 30-minute time slots
  const availableDates: SlotDay[] = []

  for (const [dateKey, staffMap] of staffAvailabilityByDate.entries()) {
    // Merge overlapping/adjacent blocks for each staff
    const staffWithMergedBlocks = new Map<number, {
      staffId: number
      staffName: string
      blocks: TimeBlock[]
    }>()

    for (const [staffId, staffData] of staffMap.entries()) {
      const mergedBlocks = mergeTimeBlocks(staffData.blocks)
      staffWithMergedBlocks.set(staffId, {
        ...staffData,
        blocks: mergedBlocks
      })
    }

    // Find the earliest and latest times across all staff
    let dayStart: Date | null = null
    let dayEnd: Date | null = null

    for (const staffData of staffWithMergedBlocks.values()) {
      for (const block of staffData.blocks) {
        if (!dayStart || block.start < dayStart) dayStart = block.start
        if (!dayEnd || block.end > dayEnd) dayEnd = block.end
      }
    }

    if (!dayStart || !dayEnd) continue

    const slots: SlotDay['slots'] = []

    // Get current time in Panama timezone (UTC-5)
    const now = o.now
    const panamaOffset = -5 * 60 // Panama is UTC-5
    const localOffset = now.getTimezoneOffset()
    const panamaTime = new Date(now.getTime() + (localOffset + panamaOffset) * 60 * 1000)
    const minimumBookingTime = panamaTime // No buffer - show all future slots

    // Round dayStart down to nearest 30 minutes
    const slotStart = new Date(dayStart)
    slotStart.setMinutes(Math.floor(slotStart.getMinutes() / 30) * 30, 0, 0)

    const currentSlot = new Date(slotStart)

    while (currentSlot < dayEnd) {
      const slotTime = currentSlot.toTimeString().slice(0, 5) // "09:00"
      const slotEnd = new Date(currentSlot.getTime() + duration * 60 * 1000)

      // Skip slots that are in the past or too soon to book
      // Compare just the datetime portion for same-day bookings
      const slotDateStr = currentSlot.toISOString().split('T')[0]
      const todayStr = panamaTime.toISOString().split('T')[0]

      if (slotDateStr === todayStr && currentSlot < minimumBookingTime) {
        // This slot is today and has already passed (or too soon)
        currentSlot.setMinutes(currentSlot.getMinutes() + 30)
        continue
      }

      // Check which staff can accommodate this slot with the full duration
      const availableStaffIds: number[] = []

      for (const [staffId, staffData] of staffWithMergedBlocks.entries()) {
        // Check if any block can fit the entire duration starting at this time
        for (const block of staffData.blocks) {
          if (currentSlot >= block.start && slotEnd <= block.end) {
            availableStaffIds.push(staffId)
            break
          }
        }
      }

      // Phase 1A resource-freedom layer: when rooms are given, the slot must
      // also have at least one v1-eligible resource free for the full duration.
      // A resource is "free" if it has no overlapping busy period from any
      // existing appointment (per Appointments[].Resources from scheduleitems).
      let resourceCheckPassed = true
      if (o.rooms) {
        if (o.rooms.eligible.size === 0) {
          // No eligible resources known → can't book this service here. Hide slot.
          resourceCheckPassed = false
        } else {
          resourceCheckPassed = false
          for (const resourceId of o.rooms.eligible) {
            const busy = o.rooms.busy.get(resourceId) || []
            const hasOverlap = busy.some(p => !(slotEnd <= p.start || currentSlot >= p.end))
            if (!hasOverlap) {
              resourceCheckPassed = true
              break
            }
          }
        }
      }

      // Only add slot if at least one staff member is available
      // (and, when rooms are given, at least one resource too)
      if (availableStaffIds.length > 0 && resourceCheckPassed) {
        slots.push({
          time: slotTime,
          displayTime: formatTime(slotTime),
          available: true,
          availableStaffIds
        })
      }

      // Move to next 30-minute slot
      currentSlot.setMinutes(currentSlot.getMinutes() + 30)
    }

    if (slots.length > 0) {
      availableDates.push({
        date: dateKey,
        displayDate: formatDate(dateKey),
        hasAvailability: true,
        slotsCount: slots.length,
        slots: slots.sort((a, b) => a.time.localeCompare(b.time))
      })
    }
  }

  // Sort dates
  availableDates.sort((a, b) => a.date.localeCompare(b.date))

  return availableDates
}

// Merge overlapping or adjacent time blocks
export function mergeTimeBlocks(blocks: TimeBlock[]): TimeBlock[] {
  if (blocks.length === 0) return []

  // Sort by start time
  const sorted = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime())

  const merged: TimeBlock[] = [sorted[0]]

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i]
    const last = merged[merged.length - 1]

    // If current block overlaps or is adjacent to last block, merge them
    if (current.start.getTime() <= last.end.getTime()) {
      last.end = new Date(Math.max(last.end.getTime(), current.end.getTime()))
    } else {
      merged.push(current)
    }
  }

  return merged
}

// Subtract blocked periods (unavailability, appointments) from an availability block
// Returns an array of remaining available time blocks
export function subtractBlockedPeriods(
  availability: TimeBlock,
  blockedPeriods: TimeBlock[]
): TimeBlock[] {
  if (blockedPeriods.length === 0) {
    return [availability]
  }

  // Sort blocked periods by start time
  const sortedBlocked = [...blockedPeriods].sort((a, b) => a.start.getTime() - b.start.getTime())

  let remainingBlocks: TimeBlock[] = [{ ...availability }]

  for (const blocked of sortedBlocked) {
    const newBlocks: TimeBlock[] = []

    for (const block of remainingBlocks) {
      // Check if blocked period overlaps with this block
      if (blocked.end <= block.start || blocked.start >= block.end) {
        // No overlap - keep block as is
        newBlocks.push(block)
      } else {
        // There is overlap - split the block

        // Part before blocked period
        if (blocked.start > block.start) {
          newBlocks.push({
            start: block.start,
            end: new Date(Math.min(blocked.start.getTime(), block.end.getTime()))
          })
        }

        // Part after blocked period
        if (blocked.end < block.end) {
          newBlocks.push({
            start: new Date(Math.max(blocked.end.getTime(), block.start.getTime())),
            end: block.end
          })
        }
      }
    }

    remainingBlocks = newBlocks
  }

  // Filter out any blocks that are too small (less than 15 minutes)
  return remainingBlocks.filter(block =>
    (block.end.getTime() - block.start.getTime()) >= 15 * 60 * 1000
  )
}

// Helper: Format time to display format
export function formatTime(time: string): string {
  const [hours, minutes] = time.split(':').map(Number)
  const period = hours >= 12 ? 'PM' : 'AM'
  const displayHours = hours % 12 || 12
  return `${displayHours}:${minutes.toString().padStart(2, '0')} ${period}`
}

// Helper: Format date to Spanish display format
export function formatDate(dateStr: string): string {
  const date = new Date(dateStr + 'T12:00:00')
  const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
                  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

  return `${days[date.getDay()]}, ${date.getDate()} de ${months[date.getMonth()]}`
}
