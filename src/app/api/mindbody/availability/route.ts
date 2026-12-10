import { NextRequest, NextResponse } from 'next/server'
import { getBookableItems, getStaffAppointmentAvailability, getScheduleItems, getStaff } from '@/lib/booking/mindbody'
import { sanitizeError, ERROR_MESSAGES } from '@/lib/booking/constants'
import { getV1EligibleResourcesPerService } from '@/lib/booking/eligibility'
import {
  freeItemsFromSchedule,
  slotDaysFromItems,
  subtractBlockedPeriods,
  type FreeItem,
  type StaffDebug,
  type TimeBlock,
} from '@/lib/booking/slots'
import {
  checkRateLimit,
  getClientIdentifier,
  RATE_LIMIT_STANDARD,
} from '@/lib/booking/rate-limit'

// GET /api/mindbody/availability?locationId=1&serviceIds=1,2,3&startDate=2026-01-15&endDate=2026-01-29&duration=90
// Returns available time slots in 15-min increments where at least one therapist
// has continuous availability for the total treatment duration
export async function GET(request: NextRequest) {
  const rl = checkRateLimit(`availability:${getClientIdentifier(request)}`, RATE_LIMIT_STANDARD)
  if (!rl.success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }
  try {
    const { searchParams } = new URL(request.url)
    const locationId = searchParams.get('locationId')
    const serviceIds = searchParams.get('serviceIds')
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const totalDuration = searchParams.get('duration') // Total duration needed in minutes

    // Validate required parameters
    if (!locationId || !serviceIds || !startDate || !endDate) {
      return NextResponse.json(
        { error: 'Faltan parámetros requeridos: locationId, serviceIds, startDate, endDate' },
        { status: 400 }
      )
    }

    // Validate locationId is a number
    const parsedLocationId = parseInt(locationId)
    if (isNaN(parsedLocationId)) {
      return NextResponse.json(
        { error: 'locationId debe ser un número válido' },
        { status: 400 }
      )
    }

    // Validate date formats (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/
    if (!dateRegex.test(startDate) || !dateRegex.test(endDate)) {
      return NextResponse.json(
        { error: 'Las fechas deben estar en formato YYYY-MM-DD' },
        { status: 400 }
      )
    }

    // Parse service IDs and validate
    const serviceIdArray = serviceIds.split(',').map(id => parseInt(id.trim()))
    if (serviceIdArray.some(isNaN)) {
      return NextResponse.json(
        { error: 'serviceIds deben ser números válidos separados por comas' },
        { status: 400 }
      )
    }

    const duration = totalDuration ? parseInt(totalDuration) : 60

    // Phase 1A feature flag: when true, slots are filtered by resource freedom
    // in addition to staff freedom. Default false → behavior unchanged.
    // See docs/PRD_ROOM_RESOURCE_BOOKING.md §6.1.
    const ROOMS_AWARE_AVAILABILITY = process.env.ROOMS_AWARE_AVAILABILITY === 'true'


    // When ROOMS_AWARE_AVAILABILITY is on, fetch the v1-eligible resources for
    // the requested service(s) at this location. Slots will be filtered to
    // require at least one of these resources to be free for the full duration.
    // For multi-service bookings, we use the first session type's eligible set
    // (Phase 1A simplification — multi-service-aware checks come in Phase 1C).
    let v1EligibleResourceIds: Set<number> = new Set()
    if (ROOMS_AWARE_AVAILABILITY && serviceIdArray.length > 0) {
      try {
        const eligibilityMap = await getV1EligibleResourcesPerService({
          sessionTypeIds: [serviceIdArray[0]],
          locationId: parsedLocationId,
        })
        v1EligibleResourceIds = eligibilityMap.get(serviceIdArray[0]) || new Set()
        if (v1EligibleResourceIds.size === 0) {
          console.warn(`No v1-eligible resources configured for service ${serviceIdArray[0]} at location ${parsedLocationId} — slot grid will be empty`)
        }
      } catch (err) {
        // Fail-safe: if eligibility lookup errors out, fall back to legacy
        // behavior (no resource filtering) rather than emptying the slot grid.
        console.error('Eligibility lookup failed, falling back to staff-only availability:', err)
        v1EligibleResourceIds = new Set()
      }
    }

    // Get available items from Mindbody
    // Note: /appointment/bookableitems REQUIRES sessionTypeIds parameter
    const availableItems: FreeItem[] = []

    // Debug info collected during processing
    let staffDebugInfo: StaffDebug[] = []

    // First, get all staff for this location - we need this to fetch unavailability data
    const allStaff = await getStaff(parsedLocationId)
    const validStaffIds = allStaff
      .filter(s => s.Id > 0 && s.AppointmentTrn !== false)
      .map(s => s.Id)


    // Primary approach: Build availability from schedule items
    // This gives us full availability windows (staff working hours minus appointments/blocks)
    // which is more comprehensive than getBookableItems (which returns limited pre-computed slots)
    const staffBlockedPeriods = new Map<number, TimeBlock[]>()

    // Resource-aware (Phase 1A): per-resource busy periods, see slots.ts
    const resourceBusyPeriods = new Map<number, TimeBlock[]>()

    if (validStaffIds.length > 0) {
      try {
        const scheduleItems = await getScheduleItems({
          locationIds: [parsedLocationId],
          staffIds: validStaffIds,
          startDate,
          endDate,
        })

        // The accumulators keep what earlier staff produced if a later record throws
        const fromSchedule = freeItemsFromSchedule(
          scheduleItems,
          {
            locationId: parsedLocationId,
            firstServiceId: serviceIdArray[0] || 0,
            trackResources: ROOMS_AWARE_AVAILABILITY,
          },
          { items: availableItems, staffBlockedPeriods, resourceBusyPeriods }
        )
        staffDebugInfo = staffDebugInfo.concat(fromSchedule.staffDebug)
      } catch (err) {
        console.error('Error fetching schedule items:', err)
      }
    }

    // Fallback: try getBookableItems if schedule items gave no results
    if (availableItems.length === 0 && serviceIdArray.length > 0) {
      try {
        // Pass only the first session type ID. Mindbody's bookableitems endpoint
        // interprets multiple sessionTypeIds as "must satisfy ALL simultaneously",
        // which returns 0 results for multi-service bookings. We only need it to
        // identify available staff windows; duration filtering happens in slot generation.
        const rawBookableItems = await getBookableItems({
          locationIds: parsedLocationId,
          sessionTypeIds: [serviceIdArray[0]],
          startDate,
          endDate,
        })

        for (const item of rawBookableItems) {
          if (!item.Staff?.Id || !item.StartDateTime || !item.EndDateTime) continue

          const itemStart = new Date(item.StartDateTime)
          const itemEnd = new Date(item.EndDateTime)
          const blockedPeriods = staffBlockedPeriods.get(item.Staff.Id) || []

          let isBlocked = false
          for (const blocked of blockedPeriods) {
            if (!(itemEnd <= blocked.start || itemStart >= blocked.end)) {
              isBlocked = true
              break
            }
          }

          if (!isBlocked) {
            availableItems.push(item)
          }
        }

      } catch (error) {
        console.error('Error fetching bookable items:', error)
      }
    }

    // Last fallback: try staff appointment availability
    if (availableItems.length === 0) {
      try {
        const staffAvailability = await getStaffAppointmentAvailability({
          locationId: parsedLocationId,
          staffIds: validStaffIds.length > 0 ? validStaffIds : undefined,
          startDateTime: `${startDate}T00:00:00`,
          endDateTime: `${endDate}T23:59:59`,
        })

        for (const staff of staffAvailability) {
          if (staff.Availabilities && staff.Availabilities.length > 0) {
            const blockedPeriods = staffBlockedPeriods.get(staff.Id) || []

            for (const avail of staff.Availabilities) {
              const availStart = new Date(avail.StartDateTime)
              const availEnd = new Date(avail.BookableEndDateTime || avail.EndDateTime)

              const effectiveBlocks = subtractBlockedPeriods(
                { start: availStart, end: availEnd },
                blockedPeriods
              )

              for (const block of effectiveBlocks) {
                availableItems.push({
                  Id: 0,
                  StartDateTime: block.start.toISOString(),
                  EndDateTime: block.end.toISOString(),
                  Staff: {
                    Id: staff.Id,
                    FirstName: staff.FirstName,
                    LastName: staff.LastName,
                  },
                  Location: {
                    Id: parsedLocationId,
                    Name: 'Location',
                  },
                  SessionType: {
                    Id: serviceIdArray[0] || 0,
                    Name: 'Service',
                  },
                })
              }
            }
          }
        }

      } catch (err) {
        console.error('Error fetching staff availability:', err)
      }
    }

    if (availableItems.length === 0) {
    } else {
    }

    // Validate API response
    if (!Array.isArray(availableItems)) {
      console.error('Invalid Mindbody response: availableItems is not an array')
      return NextResponse.json(
        { error: ERROR_MESSAGES.NO_AVAILABILITY },
        { status: 500 }
      )
    }


    const availableDates = slotDaysFromItems(availableItems, {
      durationMinutes: duration,
      now: new Date(),
      rooms: ROOMS_AWARE_AVAILABILITY
        ? { eligible: v1EligibleResourceIds, busy: resourceBusyPeriods }
        : undefined,
    })

    return NextResponse.json({
      availableDates,
      totalDates: availableDates.length,
      requestedDuration: duration,
      // Debug info
      debug: {
        requestedSessionTypeIds: serviceIdArray,
        locationId: parsedLocationId,
        rawItemsCount: availableItems.length,
        staffAvailability: staffDebugInfo,
        // Phase 1A surface so we can verify the flag's effect in soft-launch:
        roomsAwareAvailability: ROOMS_AWARE_AVAILABILITY,
        v1EligibleResourceCount: v1EligibleResourceIds.size,
        resourcesWithObservedAppointments: resourceBusyPeriods.size,
      }
    })

  } catch (error) {
    console.error('Get availability error:', error)
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}
