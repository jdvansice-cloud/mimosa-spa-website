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
  /**
   * priceCents: the promotion's flat price for its treatments, tax-exclusive; absent when not known.
   * weekdays: the days it may be booked on (getDay() numbers, 0 = Sunday); absent or null, any day.
   */
  promotion?: { id: string; name: string; serviceIds: number[]; priceCents?: number; weekdays?: number[] | null }
  /** A couples appointment: the companion's treatment (the booker's is `treatments[0]`) and, when extra time was chosen, the companion's add-on (the booker's is `addons[0]`). */
  couples?: { companion: PanelTreatment; companionAddon?: PanelTreatment }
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
