export interface PanelTreatment {
  id: number
  name: string
  durationMinutes: number
  /** Tax-exclusive, in cents. */
  priceCents: number
  isAddon: boolean
}

export interface PanelStaff {
  id: number
  name: string
  imageUrl: string | null
}

export interface PanelChoice {
  location: { id: number; name: string }
  treatments: PanelTreatment[]
  addons: PanelTreatment[]
  /** null = "El mejor horario" (any therapist). */
  staff: PanelStaff | null
  /** YYYY-MM-DD */
  date: string
  /** HH:MM */
  time: string
  promotion?: { id: string; name: string; serviceIds: number[] }
}

export interface AvailabilitySlot {
  /** HH:MM */
  time: string
  availableStaffIds: number[]
}

export interface AvailabilityDay {
  date: string
  slots: AvailabilitySlot[]
}
