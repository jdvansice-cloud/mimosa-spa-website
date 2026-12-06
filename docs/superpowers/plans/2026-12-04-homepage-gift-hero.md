# Homepage Gift Hero Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During a gift season the homepage's first screen sells gift cards, with booking one click away; outside it, today's hero is unchanged.

**Architecture:** One pure function decides which season (if any) is on, from the launch switch, the shop's saved settings and today's date in Panama. The homepage (a server page, rendered per request) calls it and renders either today's `HeroSection` or a new client component `GiftHero`. Wording lives in the message files.

**Tech Stack:** Next.js 16.3 App Router, React 19, next-intl, Tailwind, framer-motion (already used by the hero), vitest (no DOM).

**Spec:** `docs/superpowers/specs/2026-12-04-homepage-gift-hero-design.md`

## Global Constraints

- The gift hero shows only when all hold: `FEATURES.giftShop`, `gc_shop_settings.shop_enabled`, Tilopay configured, and a campaign inside its season. Otherwise `HeroSection` renders exactly as today.
- Seasons, inclusive, by the calendar day in Panama (UTC-5, no daylight saving): `dic8` 15 Oct to 8 Dec; `dic8` on 9 Dec to 25 Dec shows as `navidad`; `navidad` 15 Oct to 25 Dec; `feb14` 2 Jan to 14 Feb. Any other slug, or a day outside the season, is no gift hero.
- Shop settings that cannot be read mean today's hero (`getShopSettings` already answers the defaults: shop closed, no campaign).
- No dollar figure and no percentage anywhere in the hero.
- Spanish and English strings for every new text; no text hard-coded in the component except "Mimosa".
- The two buttons are inside the first screen at 375 px wide.
- Never name a new database column; nothing here writes to the database.
- Commit by path. Never commit `.claude/launch.json`, `src/lib/nav.ts`, `.next/`, `node_modules/`, `tsconfig.tsbuildinfo`, or another session's files.

## Review Focus

1. The day changes in Panama, not in UTC: at 04:30 UTC on 9 Dec it is still 8 Dec in Panama. Test in Task 1.
2. A campaign left selected after its season (26 Dec, 15 Feb, mid-year) shows nothing. Test in Task 1.
3. An unknown or empty campaign slug, or a closed shop, shows nothing. Test in Task 1.
4. Treatment cards off (setting empty or the bag switched off): the subhead and step 1 must not promise treatments. Covered by the look in Task 4.
5. A visitor who asks for reduced motion still sees the content at once. Covered by the look in Task 4.

---

### Task 1: The season rule

**Files:**
- Create: `src/lib/home/giftHero.ts`
- Test: `src/lib/home/giftHero.test.ts`

**Interfaces:**
- Produces: `type GiftSeason = 'dic8' | 'navidad' | 'feb14'` and `giftHeroSeason(input: { shopOpen: boolean; occasion: string | null | undefined; now: Date }): GiftSeason | null`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from 'vitest'
import { giftHeroSeason } from './giftHero'

// Noon in Panama on the given day.
const day = (iso: string) => new Date(`${iso}T17:00:00.000Z`)
const on = (occasion: string | null, iso: string, shopOpen = true) => giftHeroSeason({ shopOpen, occasion, now: day(iso) })

describe('which gift hero the homepage shows', () => {
  it('shows a campaign inside its season', () => {
    expect(on('dic8', '2026-12-04')).toBe('dic8')
    expect(on('navidad', '2026-12-04')).toBe('navidad')
    expect(on('feb14', '2027-02-01')).toBe('feb14')
  })
  it('turns Día de la Madre into Navidad the day after', () => {
    expect(on('dic8', '2026-12-08')).toBe('dic8')
    expect(on('dic8', '2026-12-09')).toBe('navidad')
    expect(on('dic8', '2026-12-25')).toBe('navidad')
    expect(on('dic8', '2026-12-26')).toBeNull()
  })
  it('shows nothing outside the season, even with the campaign still chosen', () => {
    expect(on('navidad', '2026-10-14')).toBeNull()
    expect(on('navidad', '2026-10-15')).toBe('navidad')
    expect(on('navidad', '2026-12-26')).toBeNull()
    expect(on('navidad', '2027-06-01')).toBeNull()
    expect(on('feb14', '2027-01-01')).toBeNull()
    expect(on('feb14', '2027-01-02')).toBe('feb14')
    expect(on('feb14', '2027-02-14')).toBe('feb14')
    expect(on('feb14', '2027-02-15')).toBeNull()
  })
  it('counts the day in Panama, not in UTC', () => {
    // 11:30 pm on 8 Dec in Panama is 04:30 UTC on 9 Dec.
    expect(giftHeroSeason({ shopOpen: true, occasion: 'dic8', now: new Date('2026-12-09T04:30:00.000Z') })).toBe('dic8')
    expect(giftHeroSeason({ shopOpen: true, occasion: 'dic8', now: new Date('2026-12-09T05:00:00.000Z') })).toBe('navidad')
  })
  it('shows nothing with the shop closed, no campaign, or a campaign it does not know', () => {
    expect(on('dic8', '2026-12-04', false)).toBeNull()
    expect(on(null, '2026-12-04')).toBeNull()
    expect(on('', '2026-12-04')).toBeNull()
    expect(on('halloween', '2026-12-04')).toBeNull()
  })
})
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx vitest run src/lib/home/giftHero.test.ts`
Expected: FAIL, cannot find `./giftHero`.

- [ ] **Step 3: Implement `giftHeroSeason` in `src/lib/home/giftHero.ts`**

Compare month × 100 + day of the Panama date (`now` shifted by −5 h, read with the UTC getters) against the inclusive ranges in Global Constraints.

- [ ] **Step 4: Run it and see it pass**

Run: `npx vitest run src/lib/home/giftHero.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/home/giftHero.ts src/lib/home/giftHero.test.ts
git commit -m "feat(home): the rule for which gift season the homepage hero shows"
```

### Task 2: The gift hero and its wording

**Files:**
- Create: `src/components/home/GiftHero.tsx`
- Modify: `src/messages/es.json`, `src/messages/en.json` (new `home.giftHero` block), `src/components/home/HeroSection.tsx` (click reports only)

**Interfaces:**
- Consumes: `GiftSeason` from Task 1; `HomeBookingButton` (`locale`, `className`, `onClick`); `trackEvent(name, params)` from `@/lib/analytics`; `GIFT_SHOP_PATH` from `@/lib/nav`.
- Produces: `GiftHero(props: { season: GiftSeason; treatments: boolean; image?: string; rating?: React.ReactNode })`, a client component that renders the hero section followed by the three-step row.

- [ ] **Step 1: Add the strings.** `home.giftHero` in `es.json`, with the same keys in `en.json`:

| Key | es | en |
|---|---|---|
| `season.dic8` | Día de la Madre · 8 de diciembre | Mother's Day · December 8 |
| `season.navidad` | Navidad | Christmas |
| `season.feb14` | San Valentín · 14 de febrero | Valentine's Day · February 14 |
| `title` | Regala un día de spa | Give a spa day |
| `subtitleTreatments` | Gift cards por monto o con los tratamientos que tú elijas. Llega por correo en minutos, o el día que tú elijas. | Gift cards for an amount or with the treatments you choose. It arrives by email in minutes, or on the day you choose. |
| `subtitleAmount` | Gift cards de Mimosa por el monto que tú elijas. Llega por correo en minutos, o el día que tú elijas. | Mimosa gift cards for the amount you choose. It arrives by email in minutes, or on the day you choose. |
| `cta` | Regalar ahora | Give a gift card |
| `bookCta` | Reservar mi cita | Book my appointment |
| `cardFor` | Un regalo para | A gift for |
| `cardName.dic8` / `.navidad` / `.feb14` | Mamá / Ana / Mi amor | Mom / Ana / My love |
| `cardLine1`, `cardLine2` | Masaje relajante, Facial hidratante | Relaxing massage, Hydrating facial |
| `cardFrom` | Con cariño, Sofía | With love, Sofía |
| `step1Treatments` | Elige monto o tratamientos | Choose an amount or treatments |
| `step1Amount` | Elige el monto | Choose the amount |
| `step2` | Escribe tu dedicatoria | Write your message |
| `step3` | Llega por correo | It arrives by email |

- [ ] **Step 2: Build `GiftHero`.** Same shell as `HeroSection` (full-height section, photo, the same dark overlay, gold season line in place of "Mimosa Spa Retreat", display `h1`, the two buttons with the same classes as today's). The photo is a `next/image` with `fill` and `priority`. On `md` and up the text sits left and the card preview right; below `md` the order is season line, headline, subhead, buttons, rating, card preview. The card preview is plain HTML in the look of `/gift/[token]`: dark band "Mimosa", `cardFor`, the name, a gold-bordered box with the two lines, `cardFrom`; it is `aria-hidden`. `rating` renders under the buttons. Wrap the motion in `<MotionConfig reducedMotion="user">`. Under the section, a cream row with the three steps, numbered.

- [ ] **Step 3: Report the clicks.** In `GiftHero`: the gift button calls `trackEvent('hero_click', { hero: 'gift', season, button: 'gift' })`, the booking button `{ hero: 'gift', season, button: 'book' }`. In `HeroSection`: `{ hero: 'booking', button: 'book' }` and `{ hero: 'booking', button: 'menu' }`. Nothing else in `HeroSection` changes.

- [ ] **Step 4: Check.** Run: `npx tsc --noEmit` (clean) and `npx eslint src/components/home src/messages` (no new warnings). `git restore tsconfig.tsbuildinfo`.

- [ ] **Step 5: Commit**

```bash
git add src/components/home/GiftHero.tsx src/components/home/HeroSection.tsx src/messages/es.json src/messages/en.json
git commit -m "feat(home): a gift hero with the card preview, three steps and click reports"
```

### Task 3: The homepage chooses its hero

**Files:**
- Modify: `src/app/[locale]/page.tsx`

**Interfaces:**
- Consumes: `giftHeroSeason` (Task 1), `GiftHero` (Task 2), `getShopSettings` from `@/lib/giftshop/data`, `treatmentCardsEnabled` from `@/lib/giftshop/treatmentOptions`, `isTilopayConfigured` from `@/lib/payments/tilopay`, `RatingBadge` from `@/components/proof/RatingBadge`.

- [ ] **Step 1: Wire it.** Read the shop settings only when `FEATURES.giftShop` is on. `shopOpen = FEATURES.giftShop && settings.shop_enabled && isTilopayConfigured()`. `season = giftHeroSeason({ shopOpen, occasion: settings?.occasion_slug, now: new Date() })`. Add `giftcards_banner` to the page's `getSiteImages` list. With a season: `<GiftHero season={season} treatments={FEATURES.bag && treatmentCardsEnabled(settings)} image={images.giftcards_banner} rating={<RatingBadge tone="light" />} />`; without: `<HeroSection heroImage={images.hero_banner} />` as today.

- [ ] **Step 2: Check.** Run: `npx tsc --noEmit` (clean), `npm test` (all green). `git restore tsconfig.tsbuildinfo`.

- [ ] **Step 3: Commit**

```bash
git add "src/app/[locale]/page.tsx"
git commit -m "feat(home): the homepage shows the gift hero during a gift season"
```

### Task 4: Look at it

No database write: the campaign in the admin is the owner's to choose.

- [ ] **Step 1:** On the test server (`giftshop-e2e`, port 3100), a throwaway page `src/app/[locale]/zz-gift-hero/page.tsx` renders `GiftHero` for each season, with treatments on and off. Look at desktop width and at 375 px: both buttons in the first screen, no sideways scroll, the card preview under the buttons on the phone, English at `/en/…`.
- [ ] **Step 2:** With reduced motion emulated, the content is visible at once.
- [ ] **Step 3:** The homepage itself, with no campaign chosen, still shows today's hero.
- [ ] **Step 4:** Delete the throwaway page; `git status --short -- src` shows nothing of it. `npm test`, `npx tsc --noEmit`, `npx eslint .` (38 warnings, the baseline).
- [ ] **Step 5 (owner):** choose "Día de la Madre (8 dic)" in `/admin/giftcards/shop` on the test server and look at the homepage. The live site is unaffected until the shop is launched.
