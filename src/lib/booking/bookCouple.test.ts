import { describe, it, expect, vi } from 'vitest'
import { bookCouple, type CoupleBookingDeps, type CoupleBookingInput } from './bookCouple'

// Two appointments at one start, two therapists, under the booker's client:
// both are made or neither is (couples spec §8.4). Mindbody is stood in for
// by `add`, scripted answer by answer.

const INPUT: CoupleBookingInput = {
  clientId: '100012345',
  locationId: 1,
  startDateTime: '2026-12-14T11:30:00',
  mine: { sessionTypeId: 11, duration: 60 },
  companion: { sessionTypeId: 22, duration: 60 },
  notes: { booker: 'Reservado en línea | Cita en pareja con María', companion: 'Reservado en línea | Acompañante: María · cita en pareja de Mariela' },
}

type AddArg = Parameters<CoupleBookingDeps['add']>[0]
type AddAnswer = Awaited<ReturnType<CoupleBookingDeps['add']>>

const booked = (Id: number, staff?: { FirstName?: string; LastName?: string; DisplayName?: string }): AddAnswer => ({
  success: true,
  appointment: { Id, ...(staff ? { Staff: staff } : {}) },
})
const TAKEN: AddAnswer = { success: false, error: 'Mindbody API error: InvalidBookingTime' }
const REFUSED: AddAnswer = { success: false, error: 'Mindbody API error: Client is suspended' }

const able = (...ids: number[]) => async () => ids.map((id) => ({ id, name: `Terapeuta ${id}` }))

/** Deps with four free therapists able to do both treatments, unless told otherwise; `add` answers from `script` in order. */
function fake(script: AddAnswer[], over: Partial<CoupleBookingDeps> = {}) {
  let next = 0
  const add = vi.fn(async (a: AddArg): Promise<AddAnswer> => {
    void a
    const answer = script[next++]
    if (!answer) throw new Error('add called more often than scripted')
    return answer
  })
  const remove = vi.fn(async (id: number) => {
    void id
    return true
  })
  const deps: CoupleBookingDeps = {
    freeStaff: async () => [1, 2, 3, 4],
    qualified: async () => [1, 2, 3, 4].map((id) => ({ id, name: `Terapeuta ${id}` })),
    add,
    remove,
    retryable: (e) => !!e && e.includes('InvalidBookingTime'),
    ...over,
  }
  const adds = () => add.mock.calls.map(([a]) => a)
  const staffIds = () => adds().map((a) => a.StaffId)
  const removed = () => (deps.remove as typeof remove).mock.calls.map(([id]) => id)
  return { deps, add, adds, staffIds, removed }
}

describe('bookCouple', () => {
  it('first pair works: two appointments, same start and client, never requested, therapist 1 then 2, each with its note', async () => {
    const f = fake([booked(701, { DisplayName: 'Laura' }), booked(702, { FirstName: 'Ana', LastName: 'Ríos' })])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({
      ok: true,
      booker: { appointmentIds: [701], staffId: 1, staffName: 'Laura' },
      companion: { appointmentIds: [702], staffId: 2, staffName: 'Ana Ríos' },
    })
    expect(f.adds()).toEqual([
      { ClientId: '100012345', LocationId: 1, StaffId: 1, SessionTypeId: 11, StartDateTime: '2026-12-14T11:30:00', Notes: INPUT.notes.booker, StaffRequested: false },
      { ClientId: '100012345', LocationId: 1, StaffId: 2, SessionTypeId: 22, StartDateTime: '2026-12-14T11:30:00', Notes: INPUT.notes.companion, StaffRequested: false },
    ])
    expect(f.removed()).toEqual([])
  })

  it("a therapist with no name in Mindbody's answer takes the name from that seat's qualified list; none there is null", async () => {
    const f = fake([booked(701), booked(702, {})], {
      qualified: async () => [{ id: 1, name: 'Laura' }, { id: 2 as number, name: '' }, { id: 3, name: 'X' }, { id: 4, name: 'Y' }],
    })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toMatchObject({ ok: true, booker: { staffName: 'Laura' }, companion: { staffName: null } })
  })

  it("booker's therapist refused (retryable), then the next pair works: nothing to remove, the refused one is never asked again", async () => {
    const f = fake([TAKEN, booked(703), booked(704)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({
      ok: true,
      booker: { appointmentIds: [703], staffId: 2, staffName: 'Terapeuta 2' },
      companion: { appointmentIds: [704], staffId: 3, staffName: 'Terapeuta 3' },
    })
    expect(f.staffIds()).toEqual([1, 2, 3])
    expect(f.staffIds().slice(1)).not.toContain(1)
    expect(f.removed()).toEqual([])
  })

  it("companion's therapist refused (retryable): the booker's appointment is removed once, then a pair without that therapist works", async () => {
    const f = fake([booked(701), TAKEN, booked(703), booked(704)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({
      ok: true,
      booker: { appointmentIds: [703], staffId: 1, staffName: 'Terapeuta 1' },
      companion: { appointmentIds: [704], staffId: 3, staffName: 'Terapeuta 3' },
    })
    expect(f.removed()).toEqual([701])
    expect(f.staffIds()).toEqual([1, 2, 1, 3])
    expect(f.staffIds().slice(2)).not.toContain(2)
  })

  it('three pairs refused: unavailable, no fourth pair is tried, every booker appointment is removed', async () => {
    // More pairs and more answers than three attempts would use.
    const f = fake([booked(701), TAKEN, booked(703), TAKEN, booked(705), TAKEN, booked(707), booked(708)], {
      freeStaff: async () => [1, 2, 3, 4, 5, 6],
      qualified: able(1, 2, 3, 4, 5, 6),
    })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(result).not.toHaveProperty('leftoverAppointmentIds')
    expect(f.add).toHaveBeenCalledTimes(6)
    expect(f.removed()).toEqual([701, 703, 705])
  })

  it("three booker's therapists refused: unavailable after three adds, nothing to remove", async () => {
    const f = fake([TAKEN, TAKEN, TAKEN, booked(704), booked(705)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(f.staffIds()).toEqual([1, 2, 3])
    expect(f.removed()).toEqual([])
  })

  it('pairs run out before three attempts: unavailable', async () => {
    // Two therapists: pairs [1,2] and [2,1]; once 2 is refused, none is left.
    const f = fake([booked(701), TAKEN], { freeStaff: async () => [1, 2], qualified: able(1, 2) })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(f.add).toHaveBeenCalledTimes(2)
    expect(f.removed()).toEqual([701])
  })

  it("booker's refused, not retryable: failed with Mindbody's error, nothing to remove, no other pair tried", async () => {
    const f = fake([REFUSED, booked(702), booked(703)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: Client is suspended' })
    expect(f.add).toHaveBeenCalledTimes(1)
    expect(f.removed()).toEqual([])
  })

  it("companion's refused, not retryable: the booker's is removed, failed with the error", async () => {
    const f = fake([booked(701), REFUSED, booked(703), booked(704)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: Client is suspended' })
    expect(f.removed()).toEqual([701])
    expect(f.add).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['answers false', async () => false],
    ['throws', async () => {
      throw new Error('Mindbody timeout')
    }],
  ])("the booker's appointment cannot be removed (remove %s): failed with it as left over, no further add", async (_how, remove) => {
    const f = fake([booked(701), TAKEN, booked(703), booked(704)], { remove: vi.fn(remove) })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: InvalidBookingTime', leftoverAppointmentIds: [701] })
    expect(f.add).toHaveBeenCalledTimes(2)
    expect(f.removed()).toEqual([701])
  })

  it("an add that throws on the companion's is a refusal: the booker's is removed, failed", async () => {
    let n = 0
    const add = vi.fn(async (): Promise<AddAnswer> => {
      if (n++ === 0) return booked(701)
      throw new Error('network down')
    })
    const f = fake([], { add })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({ ok: false, reason: 'failed', error: 'Error: network down' })
    expect(f.removed()).toEqual([701])
  })

  it('an answer that says booked but carries no appointment id counts as a refusal', async () => {
    const f = fake([{ success: true }, booked(702)])

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toMatchObject({ ok: false, reason: 'failed' })
    expect(f.add).toHaveBeenCalledTimes(1)
  })

  it('no pair at all (free [5], both able [5]): unavailable, add never called', async () => {
    const f = fake([booked(701), booked(702)], { freeStaff: async () => [5], qualified: able(5) })

    const result = await bookCouple(INPUT, f.deps)

    expect(result).toEqual({ ok: false, reason: 'unavailable' })
    expect(f.add).not.toHaveBeenCalled()
  })

  it('nobody free: unavailable, add never called', async () => {
    const f = fake([booked(701), booked(702)], { freeStaff: async () => [] })

    expect(await bookCouple(INPUT, f.deps)).toEqual({ ok: false, reason: 'unavailable' })
    expect(f.add).not.toHaveBeenCalled()
  })

  it('pairs each therapist with the treatment they can do', async () => {
    // 1 can only do the companion's, 2 only the booker's.
    const qualified = async (ids: number[]) => able(...(ids[0] === 11 ? [2] : [1]))()
    const f = fake([booked(701), booked(702)], { freeStaff: async () => [1, 2], qualified })

    await bookCouple(INPUT, f.deps)

    expect(f.adds().map((a) => [a.SessionTypeId, a.StaffId])).toEqual([[11, 2], [22, 1]])
  })

  it('asks who can do a treatment once when both have the same one', async () => {
    const qualified = vi.fn(able(1, 2))
    const f = fake([booked(701), booked(702)], { qualified })

    await bookCouple({ ...INPUT, companion: { sessionTypeId: 11, duration: 60 } }, f.deps)

    expect(qualified).toHaveBeenCalledTimes(1)
    expect(qualified).toHaveBeenCalledWith([11])
  })

  it('throws, having booked nothing, when who can do a treatment cannot be read', async () => {
    const f = fake([booked(701), booked(702)], {
      qualified: async () => {
        throw new Error('history unreadable')
      },
    })

    await expect(bookCouple(INPUT, f.deps)).rejects.toThrow('history unreadable')
    expect(f.add).not.toHaveBeenCalled()
  })

  describe('chains with add-ons', () => {
    const CHAINS: CoupleBookingInput = {
      ...INPUT,
      mine: { sessionTypeId: 11, duration: 60, addon: { sessionTypeId: 31 } },
      companion: { sessionTypeId: 22, duration: 60, addon: { sessionTypeId: 32 } },
    }

    it('books booker treatment, booker add-on, companion treatment, companion add-on; add-ons start at the treatment end; ids per seat in that order', async () => {
      const f = fake([booked(701, { DisplayName: 'Laura' }), booked(702), booked(703), booked(704)])

      const result = await bookCouple(CHAINS, f.deps)

      expect(result).toEqual({
        ok: true,
        booker: { appointmentIds: [701, 702], staffId: 1, staffName: 'Laura' },
        companion: { appointmentIds: [703, 704], staffId: 2, staffName: 'Terapeuta 2' },
      })
      expect(f.adds().map((a) => [a.SessionTypeId, a.StaffId, a.StartDateTime, a.Notes])).toEqual([
        [11, 1, '2026-12-14T11:30:00', INPUT.notes.booker],
        [31, 1, '2026-12-14T12:30:00', INPUT.notes.booker],
        [22, 2, '2026-12-14T11:30:00', INPUT.notes.companion],
        [32, 2, '2026-12-14T12:30:00', INPUT.notes.companion],
      ])
    })

    it('an add-on that crosses midnight rolls the date, whatever the machine zone', async () => {
      const f = fake([booked(701), booked(702), booked(703), booked(704)])

      await bookCouple({ ...CHAINS, startDateTime: '2026-12-14T23:30:00', mine: { ...CHAINS.mine, duration: 90 } }, f.deps)

      expect(f.adds()[1].StartDateTime).toBe('2026-12-15T01:00:00')
      expect(f.adds()[3].StartDateTime).toBe('2026-12-15T00:30:00')
    })

    it("a companion's bad duration throws before anything is booked", async () => {
      const f = fake([booked(701), booked(702), booked(703), booked(704)])

      await expect(bookCouple({ ...CHAINS, companion: { ...CHAINS.companion, duration: NaN } }, f.deps)).rejects.toThrow()
      expect(f.add).not.toHaveBeenCalled()
    })

    it("the companion's add-on refused (retryable): the three added come off newest first, then the next pair books", async () => {
      const f = fake([booked(701), booked(702), booked(703), TAKEN, booked(711), booked(712), booked(713), booked(714)])

      const result = await bookCouple(CHAINS, f.deps)

      expect(f.removed()).toEqual([703, 702, 701])
      expect(f.staffIds()).toEqual([1, 1, 2, 2, 1, 1, 3, 3])
      expect(result).toMatchObject({ ok: true, booker: { appointmentIds: [711, 712], staffId: 1 }, companion: { appointmentIds: [713, 714], staffId: 3 } })
    })

    it("the booker's add-on refused (retryable): the booker's therapist is refused, not the companion's", async () => {
      const f = fake([booked(701), TAKEN, booked(711), booked(712), booked(713), booked(714)])

      await bookCouple(CHAINS, f.deps)

      expect(f.removed()).toEqual([701])
      expect(f.staffIds()).toEqual([1, 1, 2, 2, 3, 3])
    })

    it("the companion's add-on refused and the booker's add-on will not come off: failed, it is left over, the others are still removed", async () => {
      const f = fake([booked(701), booked(702), booked(703), TAKEN, booked(711)], {
        remove: vi.fn(async (id: number) => id !== 702),
      })

      const result = await bookCouple(CHAINS, f.deps)

      expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: InvalidBookingTime', leftoverAppointmentIds: [702] })
      expect(f.removed()).toEqual([703, 702, 701])
      expect(f.add).toHaveBeenCalledTimes(4)
    })

    it('a removal that throws counts as not removed and the rest are still attempted; leftovers are listed in the order tried', async () => {
      const remove = vi.fn(async (id: number) => {
        if (id === 703 || id === 701) throw new Error('timeout')
        return true
      })
      const f = fake([booked(701), booked(702), booked(703), REFUSED], { remove })

      const result = await bookCouple(CHAINS, f.deps)

      expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: Client is suspended', leftoverAppointmentIds: [703, 701] })
      expect(f.removed()).toEqual([703, 702, 701])
    })

    it('a refusal that is not retryable: everything added is removed, then failed with the error', async () => {
      const f = fake([booked(701), booked(702), booked(703), REFUSED, booked(711)])

      const result = await bookCouple(CHAINS, f.deps)

      expect(result).toEqual({ ok: false, reason: 'failed', error: 'Mindbody API error: Client is suspended' })
      expect(f.removed()).toEqual([703, 702, 701])
      expect(f.add).toHaveBeenCalledTimes(4)
    })

    it('every pair refused: unavailable after three attempts, each attempt cleaned up', async () => {
      const f = fake(
        [booked(701), booked(702), booked(703), TAKEN, booked(711), booked(712), booked(713), TAKEN, booked(721), booked(722), booked(723), TAKEN],
        { freeStaff: async () => [1, 2, 3, 4, 5, 6], qualified: able(1, 2, 3, 4, 5, 6) },
      )

      const result = await bookCouple(CHAINS, f.deps)

      expect(result).toMatchObject({ ok: false, reason: 'unavailable' })
      expect(f.add).toHaveBeenCalledTimes(12)
      expect(f.removed()).toEqual([703, 702, 701, 713, 712, 711, 723, 722, 721])
    })

    it('a booker with an add-on and a companion without books three appointments', async () => {
      const f = fake([booked(701), booked(702), booked(703)])

      const result = await bookCouple({ ...CHAINS, companion: { sessionTypeId: 22, duration: 60 } }, f.deps)

      expect(result).toMatchObject({ ok: true, booker: { appointmentIds: [701, 702] }, companion: { appointmentIds: [703] } })
    })

    it('asks who can do each chain: [treatment, add-on] per seat', async () => {
      const qualified = vi.fn(able(1, 2))
      const f = fake([booked(701), booked(702), booked(703), booked(704)], { qualified })

      await bookCouple(CHAINS, f.deps)

      expect(qualified.mock.calls).toEqual([[[11, 31]], [[22, 32]]])
    })

    it('asks once when both chains have the same treatment and the same add-on', async () => {
      const qualified = vi.fn(able(1, 2))
      const f = fake([booked(701), booked(702), booked(703), booked(704)], { qualified })

      await bookCouple({ ...CHAINS, companion: { sessionTypeId: 11, duration: 60, addon: { sessionTypeId: 31 } } }, f.deps)

      expect(qualified.mock.calls).toEqual([[[11, 31]]])
    })

    it('same treatment but different add-ons asks twice', async () => {
      const qualified = vi.fn(able(1, 2))
      const f = fake([booked(701), booked(702), booked(703), booked(704)], { qualified })

      await bookCouple({ ...CHAINS, companion: { sessionTypeId: 11, duration: 60, addon: { sessionTypeId: 32 } } }, f.deps)

      expect(qualified.mock.calls).toEqual([[[11, 31]], [[11, 32]]])
    })
  })
})
