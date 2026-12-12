// The events the site's own collector (POST /api/track) keeps in web_events.
// Anything else is dropped without a word, so an event the site sends must be
// listed here to be recorded.
export const ALLOWED_EVENTS: ReadonlySet<string> = new Set([
  'page_view',
  'booking_start',
  'booking_step_auth',
  'booking_step_location',
  'booking_step_services',
  'booking_step_addons',
  'booking_step_staff',
  'booking_step_datetime',
  'booking_step_confirm',
  'booking_completed',
  'whatsapp_click',
  'lead_submit',
  'giftshop_view',
  'giftshop_checkout',
  'giftshop_paid',
  'giftshop_add_to_bag',
  'bag_open',
  'checkout_start',
  'checkout_paid',
  // A click on a homepage hero button: meta says which hero and which button.
  'hero_click',
  // A tap on the homepage "Reserva directo" strip: meta says kind, tab, id, position.
  'home_strip_click',
  // A tap on the phone's sticky bottom bar: meta says which button and on which page.
  'sticky_click',
  // A tap on step 1's "Para mí / Para dos": meta says the side chosen, the panel's entry and how many treatments are for two.
  'party_switch',
])
