import { describe, expect, it, vi } from 'vitest'
import { BOOKING_CONVERSION_SEND_TO, conversionSentKey, sendBookingConversion } from './adsConversion'
import type { BookedRecord } from './afterReserve'

const record = (confirmationNumber: string, at = '2026-12-10T15:00:00.000Z'): BookedRecord => ({
  confirmationNumber,
  at,
  session: {
    locationId: 1,
    locationName: 'Costa del Este',
    services: [{ id: 50, name: 'Mimosa Relax - 60 min' }] as never,
    startDateTime: '2026-12-11T10:00:00',
  },
})

function memoryStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('sendBookingConversion', () => {
  it('sends the same Google Ads conversion as the booking widget', () => {
    const gtag = vi.fn()
    expect(sendBookingConversion(record('MIM-1'), { gtag, storage: memoryStorage() })).toBe(true)
    expect(gtag).toHaveBeenCalledWith('event', 'conversion', { send_to: 'AW-965602203/sZRACL3F-IccEJvXt8wD' })
    expect(BOOKING_CONVERSION_SEND_TO).toBe('AW-965602203/sZRACL3F-IccEJvXt8wD')
  })

  it('sends once per booking: a reload or a second summary sends nothing', () => {
    const gtag = vi.fn()
    const storage = memoryStorage()
    sendBookingConversion(record('MIM-1'), { gtag, storage })
    expect(sendBookingConversion(record('MIM-1'), { gtag, storage })).toBe(false)
    expect(gtag).toHaveBeenCalledTimes(1)
  })

  it('a different booking in the same tab sends again', () => {
    const gtag = vi.fn()
    const storage = memoryStorage()
    sendBookingConversion(record('MIM-1'), { gtag, storage })
    expect(sendBookingConversion(record('MIM-2'), { gtag, storage })).toBe(true)
    expect(gtag).toHaveBeenCalledTimes(2)
  })

  it('a booking without a number is told apart by its time', () => {
    expect(conversionSentKey(record('', 'A'))).not.toBe(conversionSentKey(record('', 'B')))
    expect(conversionSentKey(record('MIM-9'))).toBe('mimosa-ads-booked:MIM-9')
  })

  it('without gtag nothing is sent or marked', () => {
    const storage = memoryStorage()
    expect(sendBookingConversion(record('MIM-1'), { storage })).toBe(false)
    expect(storage.getItem(conversionSentKey(record('MIM-1')))).toBeNull()
  })

  it('sends when storage cannot be read or written', () => {
    const gtag = vi.fn()
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(sendBookingConversion(record('MIM-1'), { gtag, storage: broken })).toBe(true)
    expect(gtag).toHaveBeenCalledTimes(1)
  })
})
