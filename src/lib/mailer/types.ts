export type ConsentStatus = 'yes' | 'no'
export type ConsentSource =
  | 'signin'
  | 'portal'
  | 'desk_qr'
  | 'mailchimp'
  | 'mindbody_no'
  | 'unsubscribe'
  | 'bounce'
  | 'complaint'
  | 'admin'
export type MailerFlow = 'birthday' | 'second_visit' | 'winback'
export type SendStatus = 'queued' | 'sent' | 'failed' | 'skipped' | 'holdout'

export interface OfferSettings {
  offerName: string
  shortText: string
  validDays: number
  /** JavaScript getDay() values, 0 = Sunday */
  weekdays: number[]
  serviceId: number | null
}

export interface FlowSettings {
  flow: MailerFlow
  enabled: boolean
  offer: OfferSettings
}
