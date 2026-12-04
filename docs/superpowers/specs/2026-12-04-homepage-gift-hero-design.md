# Homepage gift hero: design

Date: 4 December 2026. Owner's ask: "change the homepage hero design to sell gift cards". He chose option A of three.

## Why

The homepage hero speaks only to someone booking for themselves ("Tu refugio de paz y bienestar", **Reserva Ahora**). Día de la Madre is 8 December and Christmas follows; the online gift card shop is about to open. A visitor looking for a gift must see, in the first screen, that Mimosa sells gift cards, that the gift arrives by email in minutes, and where to click.

## Goals

- During a gift season the first screen of the homepage sells gift cards.
- Booking stays one click away in that same screen.
- The owner turns it on and off himself, with no deploy.
- A forgotten campaign never leaves a stale date on the homepage.

Not in this change: a countdown, a pop-up, a discount, any change to today's booking hero or to the other homepage sections.

Would make this a failure: the gift hero showing while the shop is closed, or bookings from the homepage falling without anyone noticing.

## Approaches considered

- **A. Seasonal gift hero (chosen).** During a campaign the hero becomes a gift hero; the rest of the year it is today's hero.
- **B. Split hero, always on.** Half booking, half gifts. Each message is weaker, and gifts are seasonal.
- **C. Today's hero plus a thin gift strip.** Safest and quickest, sells little. Kept in mind as a fallback.

## When the gift hero shows

All three must hold, otherwise today's hero shows, unchanged:

1. The shop is launched in code (`FEATURES.giftShop`).
2. The shop is open in the admin ("Tienda activa", `gc_shop_settings.shop_enabled`).
3. A campaign is chosen in the admin ("Campaña de temporada", `occasion_slug`) and today, in Panama, falls inside that campaign's season:

| Campaign | Shows | Season line |
|---|---|---|
| `dic8` Día de la Madre | 15 Oct to 8 Dec | "Día de la Madre · 8 de diciembre" |
| `dic8`, after the day | 9 Dec to 25 Dec | "Navidad" (it becomes the Christmas hero by itself) |
| `navidad` Navidad | 15 Oct to 25 Dec | "Navidad" |
| `feb14` San Valentín | 2 Jan to 14 Feb | "San Valentín · 14 de febrero" |

Outside its season a campaign shows nothing, even if it is still selected. If the shop settings cannot be read, today's hero shows.

The "Campaña de temporada" field exists today and nothing on the site reads it; this is its first use. The homepage renders on each request and the admin's save already refreshes the cached settings, so a change in the admin shows on the next visit.

## What the gift hero says

Spanish (English twins in `en.json`):

- Season line: from the table.
- Headline: "Regala un día de spa".
- Subhead, with treatment cards on: "Gift cards por monto o con los tratamientos que tú elijas. Llega por correo en minutos, o el día que tú elijas." With treatment cards off: "Gift cards de Mimosa por el monto que tú elijas. Llega por correo en minutos, o el día que tú elijas."
- Primary button (gold): "Regalar ahora", to the shop (`GIFT_SHOP_PATH`).
- Second button (outline): "Reservar mi cita", the same booking button the hero has today (`HomeBookingButton`). "Ver Tratamientos" leaves the hero in gift mode; it stays in the menu and in the sections below.
- Proof: the Google rating line the shop's own hero shows (`RatingBadge`).
- A small preview of the card the recipient gets, built in HTML (no image): "Un regalo para", a name, two treatments, a signature. Name by campaign: "Mamá" for Día de la Madre, "Ana" for Navidad, "Mi amor" for San Valentín. Beside the text on a wide screen; under the buttons on a phone.
- Under the hero, one slim row of three steps: "1 Elige monto o tratamientos", "2 Escribe tu dedicatoria", "3 Llega por correo". With treatment cards off, step 1 is "Elige el monto".

No dollar figure and no percentage in the hero.

## Look

Same structure and type as today's hero, so it reads as the same site: full-height photo with the dark overlay, gold season line, display headline, two buttons. Photo: the shop's own banner (`giftcards_banner`, managed in `/admin/imagenes`), so the owner can change it without a deploy. The buttons stay in the first screen at 375 px wide.

## Measuring

Each hero button reports its click through the existing `trackEvent` helper, naming the hero in use (gift or booking) and the button. Compare the booking button's clicks the week before and the week after the gift hero goes on.

## Left to the builder

- Whether the gift hero is a second component or a mode of `HeroSection`.
- The rule in "When the gift hero shows" as one pure function with tests (season edges in Panama time, 8 and 9 Dec, 25 and 26 Dec, 14 and 15 Feb, shop closed, no campaign).
- Motion: as today's hero, and still when the visitor asks for reduced motion.

## My calls, for the owner to check

- The seasons' start and end days in the table, and Día de la Madre becoming Navidad on 9 December by itself.
- Reusing the shop's banner photo.
- The names on the card preview.
- "Ver Tratamientos" leaving the hero while the gift hero is on.

## Changed during the build (4 December 2026)

Found while looking at it and by the review at the end; the text above is as approved.

- **A fourth condition.** Where cards are paid through the bag, the gift hero also needs the bag's online payment switched on (`checkout_settings.checkout_enabled`). With it off every payment is refused, so nothing is advertised. The switch is read only when the gift hero would otherwise show; an unanswered read counts as off.
- **Measuring.** The clicks go to the site's own event store (`track`, event `hero_click` in `web_events`, with the hero and the button), not through `trackEvent`: nothing on the site reads what that helper sends. Nothing is recorded from localhost. The site already records `booking_start`, which is the baseline for "bookings did not fall" from the first day.
- **No example card (owner, 4 December).** He uploaded a banner photo that shows the gift bag and card itself and had the example card ("Un regalo para Mamá… Con cariño, Sofía") taken out: the photo does that job. Its wording is gone from both languages.
- **Layout.** From 1024 px the words keep to the left and the right is left clear, and less dimmed, for what the photo shows; narrower, the words are centred over the photo (at tablet width the buttons' words broke onto two lines beside it) and the slice of the photo is taken right of centre, where its subject is expected. On a narrow screen the season line is smaller and stands alone, so its date stays on one line.
- **Motion.** The entrance is plain CSS: the words are in the page before any script runs, and there is none for a visitor who asks for reduced motion.
