'use client'

import { Calendar } from 'lucide-react'
import type { BagSession } from '@/lib/bag/store'
import { appointmentView } from '@/lib/bookingPanel/appointmentView'

// The appointment in checkout's summary (R3: "the bag line" of Task 10): day
// and time, spa and the therapist asked for. A time that has passed or was
// just taken shows "Elige otra hora", which reopens the panel at step 4.

export type AppointmentProblem = 'past' | 'lost' | null

export function AppointmentLine({
  locale,
  session,
  problem,
  onChooseTime,
}: {
  locale: string
  session: BagSession
  problem: AppointmentProblem
  onChooseTime(): void
}) {
  const en = locale === 'en'
  const v = appointmentView(session, locale)
  return (
    <div
      className={`mb-4 rounded-xl border px-3 py-2.5 text-sm ${
        problem ? 'border-amber-300 bg-amber-50' : 'border-beige-300 bg-cream'
      }`}
    >
      <p className="flex items-center gap-2 font-medium text-dark">
        <Calendar className="h-4 w-4 shrink-0 text-gold-600" aria-hidden />
        {v.when}
      </p>
      <p className="mt-0.5 pl-6 text-warm-gray">
        {v.spa}
        {v.therapist ? ` · ${en ? 'with' : 'con'} ${v.therapist}` : ''}
      </p>
      {problem && (
        <div role="alert" className="mt-2 pl-6">
          <p className="text-amber-800">
            {problem === 'past'
              ? en
                ? 'That time has passed.'
                : 'Ese horario ya pasó.'
              : en
                ? 'That time was just taken — you were not charged.'
                : 'Ese horario se acaba de ocupar — no se te cobró.'}
          </p>
          <button
            type="button"
            onClick={onChooseTime}
            className="mt-2 min-h-[44px] rounded-lg border border-dark bg-white px-4 text-sm font-semibold text-dark"
          >
            {en ? 'Choose another time' : 'Elige otra hora'}
          </button>
        </div>
      )}
    </div>
  )
}
