# Booking panel, step 1: sections and price tiles — short design

**Status:** APPROVED by the owner on 2026-12-09 ("Yes, build it"), on a drawing of the layout below.
**Plan:** `docs/superpowers/plans/2026-12-09-booking-panel-step1-sections.md`

## 1. Intent

The owner, Dec 9 2026: "in the new appointments widget we are missing the sections we had in the booking widget before. choosing from favorites, promotions, etc. look how it was displayed which worked quite good for the treatment selection".

The old widget's first step (`src/components/booking/steps/ServiceStep.tsx`) showed "Promociones Activas", "Nuestras Recomendaciones" (the treatments starred as recommended in Admin → Tratamientos, `treatment_settings.is_top_pick`) and then each category, all as two-column tiles with the price large, the length and an ⓘ that opened the description. The panel's step 1 (`src/components/bookingPanel/StepTreatment.tsx`) lists promotions and closed category names as plain one-line rows: no recommendations, no description, the price small.

## 2. Goals, non-goals, anti-goals

- **Goal:** step 1 of the panel offers, before anything is chosen: promotions, the recommended treatments, then the categories, as price tiles with a description one tap away.
- **Non-goals:** the couples screen (its own plan); the therapist, spa and time steps; which treatments the panel lists; the admin page (the star already exists).
- **Anti-goals:** a first screen so long that "Siguiente" feels far; a tile that shows a price the client then does not get; two looks for the same panel.

## 3. Approaches

- **A. Sections and tiles inside the panel's step 1 (chosen).** Keeps the panel's rules (one tile per treatment, its lengths chosen on the card after the tap; one promotion or treatments, never both) and takes the old widget's structure and tile.
- **B. Put the old step back as it was.** It lists every length as its own tile, lets several be ticked before "Continuar", opens every category and uses emoji headers: each of those was decided otherwise for the panel on Dec 9.
- **C. Keep the rows and add a "Recomendaciones" group of rows.** Cheapest, but it brings back neither the price tile nor the description, which is what he pointed at.

## 4. What the client sees

Before anything is chosen, under "Tu tratamiento / Elige un tratamiento.":

1. **Promociones activas** — "1 oferta especial" / "N ofertas especiales". Open. A pale gold block; each promotion is a white card: name, price, length, and "Ver N tratamientos incluidos" which opens the list inside the card. Tapping the card picks the promotion, as today. A promotion reception books (the same treatment more than once) keeps its WhatsApp link and is not a tap target. The ⓘ opens its details (its text and what it includes).
2. **Nuestras recomendaciones** — "N tratamientos destacados". Open. A pale gold block of two-column tiles: kind ("Masaje", "Facial", "Ritual"), name, price, length, ⓘ. The treatments are the starred ones, **in the exact length starred**, highest price first (the old widget's order). Tapping one chooses it in that length.
3. **The categories**, in the panel's order (Faciales, Masajes, Rituales Mimosa, then any other), each closed, as "Masajes · 11 tratamientos". Opened, the same tiles, one per treatment: a treatment with more than one length shows "Desde $79" and "60 · 90 min"; with one length, "$79" and "60 min".

The ⓘ of a tile opens a small view over the panel: the name, "60 min · $79", the description as plain text, and "Elegir este tratamiento" / "Cerrar". A treatment without a description has no ⓘ.

Once a treatment is chosen, everything is as today (its card with the lengths on top); the same sections follow under "Añade otro tratamiento · opcional", all closed, without the promotions (a promotion is a booking of its own) and without what is already chosen. In promotion mode the sections likewise follow closed. Rescheduling shows no list, as today.

English: "Active promotions" ("1 special offer" / "N special offers"), "Our recommendations" ("1 featured treatment" / "N featured treatments"), "N treatments", "From $79", "See the N treatments included" / "Hide the treatments included", "Choose this treatment", "Close", kinds "Massage" / "Facial" / "Ritual".

## 5. Decisions

Owner's: bring the sections back, displayed as in the old widget (his message); the drawn layout ("Yes, build it").

Mine, each reversible:

1. **Categories start closed** (his word of Dec 9 for the panel); promotions and recommendations start open.
2. **Category order stays** Faciales, Masajes, Rituales Mimosa (his order of Dec 9), not the old widget's.
3. **No emoji** on headers; lucide icons (`Tag`, `Star`), the panel's gold.
4. **Recommended = starred (`is_top_pick`) and visible on the menu (`is_visible`)**, read through the menu's cached list (an admin save refreshes it at once), and only if the spa's list has it. None starred, or the read failed: the section is not shown, nothing else changes.
5. **"Desde"** on a category tile whose treatment has more than one length, so no tile promises a price for a length the client did not pick.
6. **The description opens over the panel** (the panel's own dialog pattern), not in the site's modal, which would open underneath it.
7. Counts say what is listed (tiles), so a treatment in two lengths counts once.

## 6. Server

- `GET /api/booking/recommended` → `{ ids: number[] }` (the starred visible treatments, menu order); 404 while the booking panel is off; 503 when the list cannot be read.
- `GET /api/booking/promotions` also sends each promotion's `descriptionEs`, `descriptionEn` and `includes` (already read for the homepage strip).

## 7. Left to the builder

Exact spacing and class names; whether the tile is one component or two; test file layout.
