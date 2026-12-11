// Single source of truth for public routes: feeds the sitemap and nav surfaces.

// Launch switches: flip to true when each area is ready to go public.
// Hiding removes nav entries + sitemap entries and redirects the pages.
export const FEATURES = {
  parejas: false,
  giftShop: true,
  // Unified bag + online checkout (header bag icon, /checkout). Server-side
  // enablement lives in checkout_settings.checkout_enabled — both must be on.
  bag: true,
  // Admin consoles that only matter once prepaid services are sold (facturas, impresión).
  prepay: false,
  // Booking panel over the page + pay online or at the spa (spec 2026-12-09).
  bookingPanel: true,
  // Homepage redesign (docs/superpowers/specs/2026-12-09-homepage-redesign-design.md)
  homeRedesign: true,
  addonsStep: false, // Complementos as their own panel step for one person (spec 2026-12-10). Couples always have it.
  couplesBooking: true, // "Para mí / Para dos" in the booking panel (spec 2026-12-09 couples). On for everyone since Dec 11 2026 (owner). Turn a treatment off for two by unticking "En pareja", never by rolling back.
} as const

// Where the "Gift Cards" nav entries point. Flip to '/giftcards' when the
// online shop goes live (single-line change picked up by Header/Footer/tiles).
export const GIFT_CARDS_PATH = '/giftcards'

// The online gift card shop itself. Bag and checkout links always go here: the
// bag only exists once the shop is on, whatever the nav entries above point at.
export const GIFT_SHOP_PATH = '/giftcards'

export interface PublicRoute {
  /** Locale-relative path ('' = homepage) */
  path: string
  /** Include in sitemap.xml */
  sitemap: boolean
  /** Relative crawl priority */
  priority?: number
}

export const PUBLIC_ROUTES: PublicRoute[] = [
  { path: '', sitemap: true, priority: 1.0 },
  { path: '/menu', sitemap: true, priority: 0.9 },
  { path: '/menu/corporales', sitemap: true, priority: 0.9 },
  { path: '/menu/faciales', sitemap: true, priority: 0.9 },
  { path: '/menu/paquetes', sitemap: true, priority: 0.8 },
  { path: '/menu/membresia', sitemap: true, priority: 0.7 },
  { path: '/menu/giftcards', sitemap: true, priority: 0.8 },
  { path: '/giftcards', sitemap: true, priority: 0.8 },
  { path: '/promociones', sitemap: true, priority: 0.8 },
  { path: '/nosotros', sitemap: true, priority: 0.6 },
  { path: '/ubicaciones', sitemap: true, priority: 0.7 },
  { path: '/galeria', sitemap: true, priority: 0.5 },
  { path: '/reservar', sitemap: true, priority: 0.9 },
  { path: '/parejas', sitemap: FEATURES.parejas, priority: 0.9 },
  { path: '/empresas', sitemap: true, priority: 0.7 },
  { path: '/club-mimosa', sitemap: true, priority: 0.8 },
  { path: '/primera-visita', sitemap: true, priority: 0.8 },
  { path: '/referidos', sitemap: true, priority: 0.4 },
  { path: '/masajes-costa-del-este', sitemap: true, priority: 0.7 },
  { path: '/spa-san-francisco', sitemap: true, priority: 0.7 },
  { path: '/masaje-de-parejas-panama', sitemap: FEATURES.parejas, priority: 0.7 },
  { path: '/drenaje-linfatico-panama', sitemap: true, priority: 0.7 },
  { path: '/privacidad', sitemap: true, priority: 0.2 },
  { path: '/terminos', sitemap: true, priority: 0.2 },
  { path: '/politica-de-cancelacion', sitemap: true, priority: 0.2 },
]

export const LOCALES = ['es', 'en'] as const
export const DEFAULT_LOCALE = 'es'

export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') ||
  'https://www.mimosaretreat.com'
