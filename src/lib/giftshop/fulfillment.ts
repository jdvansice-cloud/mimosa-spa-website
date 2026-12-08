import crypto from 'crypto'
import { giftshopAdminClient, getShopSettings, requireShopSettings } from './data'
import { sendEmail, isEmailConfigured } from '@/lib/email/resend'
import { esc, recipientGiftEmail } from '@/lib/email/templates/giftcard'
import { orderReceiptEmail } from '@/lib/email/templates/orderReceipt'
import { buildSingleCardReceiptData, pickupNotices, sendPickupNotices, staffPickupLabel } from '@/lib/orders/orderReceipt'
import { pickupSpas } from '@/lib/giftshop/pickupBranches'
import { isBagChildOrderNumber } from '@/lib/orders/giftCardItems'
import { deliveryPlan } from '@/lib/giftshop/deliveryPlan'
import { expiryDate, validityMonthLabel } from '@/lib/giftshop/validity'
import { usdWhole } from '@/lib/money'
import { recipientPosition } from '@/lib/giftshop/recipientPosition'
import {
  purchaseGiftCard,
  searchClients,
  addClient,
  getCustomPaymentMethods,
  type CustomPaymentMethod,
} from '@/lib/booking/mindbody'
import { stepTimer, type StepTimer } from '@/lib/timing'
import { readTreatmentsCardId } from '@/lib/giftshop/treatmentOptions'
import { sendTemplateMessage, isWatiConfigured } from '@/lib/booking/wati'
import {
  GIFT_WHATSAPP_TEMPLATE,
  GIFT_WHATSAPP_TIMEOUT_MS,
  giftWhatsappParameters,
  whatsappSendFailure,
} from '@/lib/giftshop/whatsappMessage'
import { alertSpaOfWhatsappFailure, notifyWhatsappFailure } from '@/lib/giftshop/whatsappDelivery'
import { SITE_URL } from '@/lib/nav'
import { shownSender } from '@/lib/giftshop/senderName'

// Idempotent fulfillment pipeline for a PAID gc_orders row. Each step
// checkpoints on columns so a crash mid-way is completed by the cron with no
// duplicate cards, bonus credits or emails.

const BONUS_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no 0/O/1/I/L

function randomSerial(prefix: string, len = 6): string {
  let out = ''
  const bytes = crypto.randomBytes(len)
  for (let i = 0; i < len; i++) out += BONUS_ALPHABET[bytes[i] % BONUS_ALPHABET.length]
  return `${prefix}-${out}`
}

function viewToken(): string {
  return crypto.randomBytes(16).toString('base64url')
}

// Mindbody custom tender names per Tilopay payment method, so the accountant
// can reconcile Mindbody sales ↔ Tilopay transactions ↔ bank deposits by
// method. These must exist as custom payment methods in Mindbody.
const WEB_TENDERS = {
  yappy: 'Yappy Web',
  visaMc: 'Visa/MC Web',
  amex: 'AMEX Web',
} as const

/**
 * Map the Tilopay authorization to a tender name. Input is the structured
 * "<selected_method>|<crd>|<brand>" stored by the callback (older rows may be
 * unstructured — handled below).
 *
 * Signals, strongest first:
 *  - selected_method: 'yappy' text or Tilopay's Yappy method id (18)
 *  - brand text anywhere: amex/american, visa, master
 *  - masked PAN in crd: 3xxx… = Amex, 4xxx…/5xxx…/2xxx… = Visa/MC
 * Unknown → Visa/MC Web (the most common case; verify per-method during
 * test-mode purchases and adjust if Tilopay's field names differ).
 */
export function tenderNameFor(tilopayMethod: string | null): string {
  const raw = (tilopayMethod || '').toLowerCase()
  const [method = '', crd = '', brand = ''] = raw.split('|')

  // Yappy: explicit text, or the bare method id 18 (exact token — never a
  // substring match, which would collide with masked card digits).
  if (raw.includes('yappy')) return WEB_TENDERS.yappy
  if (/^0*18$/.test(method.trim())) return WEB_TENDERS.yappy

  // Brand text (from brand field, method text or crd label)
  if (raw.includes('amex') || raw.includes('american')) return WEB_TENDERS.amex
  if (brand.includes('visa') || brand.includes('master')) return WEB_TENDERS.visaMc
  if (method.includes('visa') || method.includes('master')) return WEB_TENDERS.visaMc

  // Masked PAN heuristic: first digit of the card number in crd
  const firstDigit = crd.replace(/\D/g, '').charAt(0)
  if (firstDigit === '3') return WEB_TENDERS.amex
  if (firstDigit === '4' || firstDigit === '5' || firstDigit === '2') {
    return WEB_TENDERS.visaMc
  }

  return WEB_TENDERS.visaMc
}

/** Who is buying, as Mindbody needs it to find the client or create one. */
interface Buyer {
  email: string
  name: string | null
  phone: string | null
}

/**
 * What is the same for every card of one purchase and costs a round trip to
 * Mindbody each time: who the buyer is there, and the custom payment methods.
 * Each is asked on first need and shared by everything issued with the same
 * object (the pipeline makes one per run), so a purchase of five cards asks
 * once, not five times. Measured 2026-12-02: about a second per card.
 *
 * A lookup that failed, or a payment-method list that came back empty, is not
 * kept: the next card asks again, as it always did.
 */
export interface PurchaseLookups {
  /** The buyer's Mindbody client: found by email, created when there is none. */
  buyerClientId(buyer: Buyer): Promise<string | number>
  paymentMethods(): Promise<CustomPaymentMethod[]>
}

async function findOrCreateClient(buyer: Buyer): Promise<string | number> {
  const found = await searchClients(buyer.email)
  let clientId: string | number | undefined
  if (Array.isArray(found) && found.length > 0) {
    clientId = found[0].Id
  } else {
    const [first, ...rest] = String(buyer.name || 'Cliente Web').split(/\s+/)
    const created = await addClient({
      FirstName: first,
      LastName: rest.join(' ') || 'Web',
      Email: buyer.email,
      MobilePhone: String(buyer.phone || '60000000').replace(/\D/g, '') || '60000000',
    })
    clientId = created?.Id
  }
  if (!clientId) throw new Error('Could not resolve Mindbody client')
  return clientId
}

export function purchaseLookups(): PurchaseLookups {
  const clients = new Map<string, Promise<string | number>>()
  let methods: Promise<CustomPaymentMethod[]> | null = null
  return {
    buyerClientId(buyer) {
      const key = buyer.email.trim().toLowerCase()
      let asked = clients.get(key)
      if (!asked) {
        const asking = findOrCreateClient(buyer)
        asked = asking
        clients.set(key, asking)
        asking.catch(() => {
          if (clients.get(key) === asking) clients.delete(key)
        })
      }
      return asked
    },
    paymentMethods() {
      if (!methods) {
        const asking = getCustomPaymentMethods()
        methods = asking
        const forget = () => {
          if (methods === asking) methods = null
        }
        // An answer with no methods in it is no list to sell by either.
        asking.then((list) => {
          if (list.length === 0) forget()
        }, forget)
      }
      return methods
    },
  }
}

/** The picture's alt text in the recipient's email: names the kind and the person. */
function recipientPictureAlt(locale: string | null, itemKind: string | null, recipient: string): string {
  const certificate = itemKind === 'treatments' || itemKind === 'experience'
  return locale === 'en'
    ? `${certificate ? 'Gift certificate' : 'Gift card'} for ${recipient}`
    : `${certificate ? 'Certificado de regalo' : 'Gift card'} para ${recipient}`
}

/**
 * Resolve the tender for the Mindbody registration. The business uses exactly
 * three Tilopay-linked tenders in Mindbody: "Yappy Web", "Visa/MC Web",
 * "AMEX Web". If the matching one can't be found, we THROW — the order lands
 * in mindbody_status=failed with a clear error and the cron retries, instead
 * of silently posting under a tender the accountant can't reconcile.
 *
 * `lookups` is the purchase's, so its other sales and cards do not ask
 * Mindbody for the payment methods again; without one this asks by itself.
 */
export async function resolvePaymentInfo(
  tilopayMethod: string | null,
  amountCents: number,
  lookups: PurchaseLookups = purchaseLookups()
): Promise<{ paymentInfo: { Type: string; Metadata?: Record<string, unknown> }; tender: string }> {
  const wanted = tenderNameFor(tilopayMethod)
  const methods = await lookups.paymentMethods()
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const match = methods.find((m) => norm(m.Name) === norm(wanted))
  if (!match) {
    throw new Error(
      `Custom payment method "${wanted}" not found in Mindbody (have: ${methods
        .map((m) => m.Name)
        .join(', ')})`
    )
  }
  return {
    paymentInfo: {
      Type: 'Custom',
      Metadata: { Id: match.Id, Amount: amountCents / 100 },
    },
    tender: match.Name,
  }
}

export interface FulfillOptions {
  /**
   * Post a Mindbody sale that failed once more. Asked for by the cron's retry
   * pass and by "retry" in the admin list; every other run leaves a failed sale
   * as it is. The caller does not mark the order first: see registerInMindbody.
   */
  retryFailedSale?: boolean
}

/**
 * `lookups` is shared by the cards of one purchase (see PurchaseLookups); a
 * card issued by itself (the standalone shop, a cron retry) brings its own.
 */
export async function fulfillOrder(
  orderId: string,
  lookups: PurchaseLookups = purchaseLookups(),
  opts: FulfillOptions = {}
): Promise<void> {
  const supabase = giftshopAdminClient()
  // Where this card's time goes, logged once it is issued.
  const timer = stepTimer()

  const { data: order, error } = await supabase
    .from('gc_orders')
    .select('*')
    .eq('id', orderId)
    .single()
  if (error || !order) throw new Error(`Order not found: ${orderId}`)
  if (order.status !== 'paid' && order.status !== 'fulfilled') return

  let giftCardId: string | null = order.gift_card_id

  // --- Step 1: mint serial + gift_cards row (skip if already done) ---------
  if (!giftCardId) giftCardId = await timer.step('card', async () => {
    // An online order's card is saved under the order's own id. The card is
    // made first and noted on the order second, and that second write can be
    // lost (or the run killed before it). The card is then still this order's:
    // the next run finds it here by its id and notes it, instead of making the
    // order a second card with a new serial and selling that one too. Nothing
    // has been sold or sent for a card found this way, because a run that could
    // not note its card stops before both (recordCardOnOrder).
    const cardId = orderId
    const recordCardOnOrder = async (serial: string) => {
      const { error: recordError } = await supabase
        .from('gc_orders')
        .update({ gift_card_id: cardId })
        .eq('id', orderId)
      if (!recordError) return
      const problem =
        `gift card ${serial} (${cardId}) could not be recorded on order ${order.order_number}: ${recordError.message}`
      console.error(`${problem}. Nothing was sold or sent for it; the next run records this same card.`)
      throw new Error(problem)
    }
    const { data: made, error: madeError } = await supabase
      .from('gift_cards')
      .select('serial')
      .eq('id', cardId)
      .maybeSingle()
    // Not knowing is not "there is none": a second card cannot be taken back.
    if (madeError) {
      throw new Error(`the card of order ${order.order_number} could not be looked for: ${madeError.message}`)
    }
    if (made) {
      await recordCardOnOrder(made.serial as string)
      return cardId
    }

    // The serial series and the branch come from the shop settings, and a card
    // cannot be re-issued: when they cannot be read, nothing is issued (not on
    // the defaults, which are the legacy series and branch 1). The order stays
    // paid and the cron runs it again.
    const settings = await requireShopSettings()
    // A gift card bought alongside a booking registers at the spa delivering the
    // service (carried on the order); a gift-card-only sale has no location the
    // customer picked, so it falls back to the shop's configured branch.
    const locationId: number =
      order.mindbody_location_id ?? settings.default_mindbody_location_id

    // Validity comes from the catalogue item when it sets one (Privilege cards
    // differ by tier); otherwise one year. select('*') tolerates the column
    // not existing yet (migration 20261202 pending).
    //
    // "Sets none" is an answer the catalogue gave (so is an item that is gone).
    // A read the database did not answer is not: the card's expiry is written
    // once, so a six-month card issued on it would carry a year for good. It is
    // read before the serial is claimed, and nothing is issued without it: the
    // order stays paid and the cron runs it again.
    let validityMonths: unknown = null
    if (order.catalog_item_id) {
      const { data: catItem, error: catError } = await supabase
        .from('gc_catalog_items')
        .select('*')
        .eq('id', order.catalog_item_id)
        .maybeSingle()
      if (catError) {
        throw new Error(
          `the catalogue item of order ${order.order_number} could not be read for its card's validity: ${catError.message}`
        )
      }
      validityMonths = (catItem as { validity_months?: number | null } | null)?.validity_months ?? null
    }

    // Mint from the admin-managed sequence when one is configured (so the
    // online channel has its own prefix and counter, visible in
    // /admin/giftcards/config); otherwise fall back to the legacy MW- series.
    //
    // The serial is claimed BEFORE the row exists, so a failure here leaves a
    // gap in the sequence. That is deliberate: each retry then mints a FRESH
    // serial, which keeps this step self-healing. (Minting inside the insert's
    // transaction would avoid gaps, but a serial clash would roll back and
    // re-mint the same number forever.)
    const { data: serialData, error: serialError } = settings.serial_config_id
      ? await supabase.rpc('next_giftcard_serial', { p_config_id: settings.serial_config_id })
      : await supabase.rpc('next_online_giftcard_serial')
    if (serialError || !serialData) {
      throw new Error(`Serial mint failed: ${serialError?.message}`)
    }
    const isExperience = order.item_kind === 'experience'
    // A treatment card is worth what was paid, kept with its tax like an
    // experience; it shows its treatments and never a dollar figure.
    const isTreatments = order.item_kind === 'treatments'
    const keepsTax = isExperience || isTreatments
    // gift_cards.promotion_id points at promotions (a foreign key), so a
    // promotion deleted after payment would refuse the insert on every retry:
    // a paid card must not wait on it. Linked only while the promotion is still
    // there (a failed look-up counts as gone); its name is the snapshot and stays.
    let promotionId: string | null = null
    if (isTreatments && order.promotion_id) {
      const { data: promotion, error: promotionError } = await supabase
        .from('promotions')
        .select('id')
        .eq('id', order.promotion_id)
        .maybeSingle()
      if (!promotionError && promotion) promotionId = order.promotion_id
    }
    const { data: card, error: cardError } = await supabase
      .from('gift_cards')
      .insert({
        id: cardId,
        serial: serialData as string,
        format: 'gift_card',
        channel: 'online',
        buyer_name: order.buyer_name || order.buyer_email,
        buyer_email: order.buyer_email,
        buyer_phone: order.buyer_phone,
        recipient_name: order.recipient_name,
        recipient_email: order.recipient_email,
        // Issued at face value; a discounted order was charged less (total_cents).
        amount_cents: order.face_value_cents ?? order.total_cents,
        base_amount_cents: keepsTax ? order.base_amount_cents : null,
        tax_cents: keepsTax ? order.itbms_cents : null,
        gift_treatment_names: isTreatments
          ? order.treatment_names
          : isExperience && order.item_name ? [order.item_name] : null,
        message: order.gift_message,
        view_token: viewToken(),
        expires_at: expiryDate(new Date(), validityMonths).toISOString(),
        print_amount: !isTreatments,
        print_message: !!order.gift_message,
        print_recipient: true,
        print_treatments: keepsTax,
        gift_card_serial_config_id: settings.serial_config_id ?? null,
        mindbody_location_id: locationId,
        // Only a treatment card can hold a promotion; other cards insert what they always did.
        ...(promotionId ? { promotion_id: promotionId } : {}),
        ...(isTreatments && order.promotion_name ? { promotion_name: order.promotion_name } : {}),
      })
      .select('id')
      .single()
    if (cardError || !card) throw new Error(`Card insert failed: ${cardError?.message}`)
    await recordCardOnOrder(serialData as string)
    return cardId
  })

  // --- Step 2: Mindbody registration (async, retryable, never blocks) ------
  // A waiting sale is posted by the run that finishes the order, and by no
  // other. On a finished order "waiting" no longer means "not posted yet": a
  // run began the sale and never wrote how it ended (it was killed, or the
  // write was lost), or another run took a failed sale a moment ago and is
  // posting it now. Mindbody may have the sale either way, so no run posts it,
  // whoever starts it: the cron reports the order until staff settle it
  // (pass (h)).
  const saleIsDue =
    (order.mindbody_status === 'pending' && order.status === 'paid') ||
    (order.mindbody_status === 'failed' && opts.retryFailedSale === true)
  // False only when Mindbody took the sale in this run and that could not be
  // written on the order (see registerInMindbody and step 4).
  const saleOnRecord = saleIsDue ? await registerInMindbody(order, giftCardId!, lookups, timer) : true

  // --- Step 3: bonus card (skip if already issued), step 4: delivery --------
  // The buyer's receipt always goes now; only the gift itself waits for
  // scheduled_send_at (the cron sends it when due).
  const scheduled = !!order.scheduled_send_at && new Date(order.scheduled_send_at) > new Date()
  // A bonus card that could not be settled, or a delivery that could not read
  // what it needs, throws, and the run ends here: a paid order stays paid, the
  // cron runs it again, and the stamps make each email go once. Finishing it
  // instead would leave it with no bonus, or with nothing sent, and no pass of
  // the cron to make up for either. The bonus is settled before the first
  // email because the receipt is what tells the buyer about it.
  //
  // One order must not stay paid, though: the one whose sale Mindbody took in
  // this run and the run could not record. It still says the sale is waiting,
  // and the run of a paid order posts a waiting sale, so the cron would sell
  // the same card a second time. That order is finished whatever its delivery
  // did: nothing posts the sale of a finished order, and the cron reports it
  // until staff settle it (pass (h)). Its emails have not gone, and the throw
  // after the write says so to whoever started this run.
  let deliveryFailure: unknown = null
  try {
    if (!order.bonus_card_id) await maybeIssueBonusCard(orderId, order)
    await timer.step('emails', () => deliverOrder(orderId, { receiptOnly: scheduled }))
  } catch (e) {
    if (saleOnRecord) throw e
    deliveryFailure = e
  }

  await supabase
    .from('gc_orders')
    .update({
      status: 'fulfilled',
      fulfilled_at: order.fulfilled_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)

  if (deliveryFailure) {
    const why = deliveryFailure instanceof Error ? deliveryFailure.message : String(deliveryFailure)
    throw new Error(
      `gift card ${order.order_number}: its Mindbody sale is not on the order, and its emails were not sent (${why})`
    )
  }

  console.log(`gift card ${order.order_number} issued in ${timer.elapsed()}: ${timer.summary()}`)
}

/** What the Mindbody sale reads of a gc_orders row. */
interface OrderToSell {
  id: string
  order_number: string
  catalog_item_id: string | null
  /** 'treatments' is sold as the open-value card the shop settings name, not as a catalogue item. */
  item_kind: string | null
  item_name: string | null
  total_cents: number
  buyer_email: string
  buyer_name: string | null
  buyer_phone: string | null
  recipient_name: string
  recipient_email: string | null
  gift_message: string | null
  tilopay_method: string | null
  mindbody_location_id: number | null
  mindbody_status: string
  mindbody_attempts: number | null
}

/**
 * `order` is the row fulfillOrder read. It is not read a second time here: a
 * second read that failed used to end this step without a word, and the order
 * went on to "fulfilled" still waiting for a sale that nothing would post.
 *
 * Waiting ('pending') on a finished order therefore means one thing: a run
 * began this sale and its outcome was never written (the run was killed, or the
 * write failed). Mindbody may or may not have that sale, so nothing retries it:
 * the cron reports it instead (pass (h)), and fulfillOrder does not come here
 * for it, whoever started the run (see saleIsDue).
 *
 * Answers `false` in one case: Mindbody took the sale, and that could not be
 * written on the order. The order still says 'pending' then, so the caller must
 * not leave it paid: the next run of a paid order would post the sale again.
 * (A sale that failed is different: trying it again is what the cron does.)
 */
async function registerInMindbody(
  order: OrderToSell,
  giftCardId: string,
  lookups: PurchaseLookups,
  timer: StepTimer
): Promise<boolean> {
  const supabase = giftshopAdminClient()
  const orderId = order.id

  // A failed sale is taken by the run that posts it again: failed → pending,
  // and only while it is still failed. This is the last thing before the sale,
  // not something the caller does before the run: a run that cannot read the
  // order leaves it failed, where the next cron run finds it again. The
  // condition also makes two runs at once post one sale (the cron and "retry"
  // in the admin list, or "retry" on a list that still shows a sale the cron
  // has posted since).
  if (order.mindbody_status === 'failed') {
    const { data: taken, error: takeError } = await supabase
      .from('gc_orders')
      .update({ mindbody_status: 'pending' })
      .eq('id', orderId)
      .eq('mindbody_status', 'failed')
      .select('id')
    if (takeError) {
      console.error(`gift card sale of ${order.order_number} not retried: the order could not be taken:`, takeError.message)
    }
    if (takeError || !taken?.length) return true
  }

  // A treatment card is sold as the open-value card the shop settings name,
  // with no layout, read fresh (checkout read it fresh to sell the card). It
  // was paid for, so without a card it must not end quietly: it is recorded
  // as a failed sale, which the cron retries and staff can retry, once the
  // owner fills the setting in.
  let item: { mindbody_giftcard_id: number | string | null; mindbody_layout_id: number | string | null } | null
  if (order.item_kind === 'treatments') {
    const treatmentsCard = await readTreatmentsCardId(supabase)
    if (!treatmentsCard.ok || treatmentsCard.cardId === null) {
      const msg = treatmentsCard.ok
        ? 'No hay tarjeta de Mindbody elegida para gift cards de tratamientos'
        : `No se pudo leer la tarjeta de Mindbody elegida para gift cards de tratamientos: ${treatmentsCard.error}`
      await supabase
        .from('gc_orders')
        .update({
          mindbody_status: 'failed',
          mindbody_error: msg.slice(0, 500),
          mindbody_attempts: (order.mindbody_attempts ?? 0) + 1,
        })
        .eq('id', orderId)
      return true
    }
    item = { mindbody_giftcard_id: treatmentsCard.cardId, mindbody_layout_id: null }
  } else {
    // Catalog item must be mapped to a Mindbody GC product; otherwise the card
    // stays app-native and front desk sells our serial at first redemption.
    // "Not mapped" is an answer the catalogue gave (the item has no product,
    // or is gone). A read the database did not answer is not that answer:
    // 'skipped' is for good, so it is recorded as a failed sale, like the
    // treatment card's setting above, and the cron retries it.
    const { data: catalogItem, error: catalogError } = order.catalog_item_id
      ? await supabase
          .from('gc_catalog_items')
          .select('mindbody_giftcard_id, mindbody_layout_id')
          .eq('id', order.catalog_item_id)
          .maybeSingle()
      : { data: null, error: null }
    if (catalogError) {
      await supabase
        .from('gc_orders')
        .update({
          mindbody_status: 'failed',
          mindbody_error: `catalogue item could not be read: ${catalogError.message}`.slice(0, 500),
          mindbody_attempts: (order.mindbody_attempts ?? 0) + 1,
        })
        .eq('id', orderId)
      return true
    }
    item = catalogItem

    if (!item?.mindbody_giftcard_id) {
      await supabase
        .from('gc_orders')
        .update({ mindbody_status: 'skipped', mindbody_error: 'No Mindbody GC product mapped' })
        .eq('id', orderId)
      return true
    }
  }

  try {
    // An order that names no branch is sold at the shop's. When the settings
    // cannot be read there is no sale (not one at branch 1): the throw lands in
    // the catch below like any other failed attempt, and the cron retries it.
    const locationId: number =
      order.mindbody_location_id ?? (await requireShopSettings()).default_mindbody_location_id

    // Find-or-create the buyer as a Mindbody client: once per purchase.
    const clientId = await timer.step('client lookup', () =>
      lookups.buyerClientId({ email: order.buyer_email, name: order.buyer_name, phone: order.buyer_phone })
    )

    // Tender mirrors how the buyer paid at Tilopay (Yappy Web / Visa/MC Web /
    // AMEX Web) so Mindbody reports reconcile per method against Tilopay.
    const { paymentInfo, tender } = await timer.step('payment methods', () =>
      resolvePaymentInfo(order.tilopay_method, order.total_cents, lookups)
    )

    // Our serial IS the redemption code: Mindbody honours a supplied BarcodeId
    // (verified in sandbox), so the number printed on the card, the one the
    // front desk scans, and the one we track are all the same — instead of the
    // customer holding MO000002 while Mindbody knows it as 756806372052.
    const { data: cardRow, error: cardError } = await supabase
      .from('gift_cards')
      .select('serial, amount_cents')
      .eq('id', giftCardId)
      .single()
    // Without the card there is no serial to post the sale under: Mindbody
    // would give the card a number of its own, and the order would say it was
    // sold. A read that was not answered is a failed attempt like any other
    // (the catch below), posted by the cron's retry once the card can be read.
    if (cardError || !cardRow) {
      throw new Error(`the card could not be read for its sale: ${cardError?.message ?? 'no row'}`)
    }

    const isTreatmentCard = order.item_kind === 'treatments'
    const result = await timer.step('Mindbody sale', () => purchaseGiftCard({
      test: process.env.GIFTCARD_TEST_MODE === '1',
      locationId,
      giftCardId: Number(item.mindbody_giftcard_id),
      layoutId: item.mindbody_layout_id ? Number(item.mindbody_layout_id) : undefined,
      barcodeId: cardRow?.serial || undefined,
      purchaserClientId: clientId,
      recipientName: order.recipient_name,
      // A treatment card carries neither to Mindbody: whatever Mindbody might
      // send the recipient could show the card's value, and the site sends its
      // own gift email, which shows none.
      recipientEmail: isTreatmentCard ? undefined : order.recipient_email || undefined,
      giftMessage: isTreatmentCard ? undefined : order.gift_message || undefined,
      title: order.item_name || undefined,
      paymentInfo,
    }))

    if (result?.BarcodeId) {
      // Normally identical to our serial. If Mindbody ever overrides it, the
      // returned value wins — that's what redemption will actually accept.
      if (cardRow?.serial && result.BarcodeId !== cardRow.serial) {
        console.warn(
          `Mindbody assigned barcode ${result.BarcodeId} instead of serial ${cardRow.serial}`
        )
      }
      await supabase
        .from('gift_cards')
        .update({ mindbody_barcode_id: result.BarcodeId })
        .eq('id', giftCardId)
    }
    // Mindbody decides what the card is worth. If that is not the value our card
    // shows, the buyer holds a card that says one amount and redeems for
    // another: flag it loudly. Two things keep them equal: the admin picker
    // takes value and price from Mindbody's product, and the sale is always for
    // the product's full price, because Mindbody sets the value from the amount
    // paid. The open-value card a treatment card is sold as does so by design
    // (spec 7.1), and a fixed $50 card posted for $45 came back worth $45 (test
    // order MO-000405, 2026-12-05), which is why no discount code applies to a
    // gift card (takesNoDiscountCode in lib/orders/promo.ts).
    let valueNote: string | null = null
    if (typeof result?.Value === 'number' && typeof cardRow?.amount_cents === 'number') {
      const mindbodyCents = Math.round(result.Value * 100)
      if (mindbodyCents !== cardRow.amount_cents) {
        valueNote =
          `Valor distinto: la tarjeta ${cardRow.serial} dice ${(cardRow.amount_cents / 100).toFixed(2)} ` +
          `y Mindbody la emitió por ${result.Value.toFixed(2)} (gift card ${item.mindbody_giftcard_id})`
        console.error(`ALARM: gift card value mismatch on ${order.order_number}: ${valueNote}`)
      }
    }
    const { error: recordError } = await supabase
      .from('gc_orders')
      .update({
        mindbody_status: 'registered',
        mindbody_registered_at: new Date().toISOString(),
        mindbody_tender: tender,
        mindbody_error: valueNote,
      })
      .eq('id', orderId)
    if (recordError) {
      console.error(
        `ALERT: gift card sale of ${order.order_number} was posted in Mindbody and could not be recorded on the order:`,
        recordError.message
      )
      return false
    }
    return true
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Mindbody registration failed'
    await supabase
      .from('gc_orders')
      .update({
        mindbody_status: 'failed',
        mindbody_error: msg.slice(0, 500),
        mindbody_attempts: (order.mindbody_attempts ?? 0) + 1,
      })
      .eq('id', orderId)
    return true
  }
}

/**
 * Settles the order's bonus card before the emails: the one a run already
 * issued for it, a new one when a rule grants it, or none.
 *
 * The buyer learns of the bonus card from the receipt, which goes once, in the
 * step right after this one. So "none" has to be an answer the database gave
 * (no rule applies). A read or a write it did not answer throws instead: the
 * order is not finished with no bonus (nothing looks at a finished order's
 * bonus again), and the run that does settle it still has the receipt to send.
 */
async function maybeIssueBonusCard(
  orderId: string,
  order: {
    order_number: string
    total_cents: number
    buyer_name: string | null
    buyer_email: string
    buyer_phone: string | null
  }
) {
  const supabase = giftshopAdminClient()
  const recordOnOrder = async (bonusCardId: string) => {
    const { error: recordError } = await supabase
      .from('gc_orders')
      .update({ bonus_card_id: bonusCardId })
      .eq('id', orderId)
    if (recordError) {
      throw new Error(
        `bonus card ${bonusCardId} could not be recorded on order ${order.order_number}: ${recordError.message}`
      )
    }
  }

  // The bonus card is made first and noted on the order second, and that second
  // write can be lost (or the run killed before it). The card names its order,
  // so the next run finds it here and notes it, whatever the rules say by then,
  // instead of issuing the buyer a second one. Not knowing is not "there is
  // none": a look that was not answered issues nothing.
  const { data: issued, error: issuedError } = await supabase
    .from('bonus_cards')
    .select('id')
    .eq('source_order_id', orderId)
    .eq('kind', 'promo')
    .order('issued_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (issuedError) {
    throw new Error(`the bonus card of order ${order.order_number} could not be looked for: ${issuedError.message}`)
  }
  if (issued) {
    await recordOnOrder(issued.id as string)
    return
  }

  const now = new Date().toISOString()
  const { data: rules, error: rulesError } = await supabase
    .from('bonus_rules')
    .select('*')
    .eq('is_active', true)
    .lte('min_total_cents', order.total_cents)
    .order('bonus_cents', { ascending: false })
    .limit(5)
  if (rulesError) {
    throw new Error(`the bonus rules could not be read for order ${order.order_number}: ${rulesError.message}`)
  }

  const rule = (rules || []).find(
    (r) => (!r.starts_at || r.starts_at <= now) && (!r.ends_at || r.ends_at >= now)
  )
  // A rule that grants nothing is no bonus: the table refuses a card worth
  // nothing, which would hold the order on every run.
  if (!rule || !(rule.bonus_cents > 0)) return

  // Serial collision retry (random alphabet, unique constraint backs us up).
  let refusal = 'no free serial in three tries'
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: bonus, error } = await supabase
      .from('bonus_cards')
      .insert({
        serial: randomSerial('BN'),
        kind: 'promo',
        amount_cents: rule.bonus_cents,
        owner_name: order.buyer_name,
        owner_email: order.buyer_email,
        owner_phone: order.buyer_phone,
        source_order_id: orderId,
        expires_at: new Date(
          Date.now() + (rule.validity_days ?? 90) * 24 * 3600 * 1000
        ).toISOString(),
        view_token: viewToken(),
      })
      .select('id')
      .single()
    if (!error && bonus) {
      await recordOnOrder(bonus.id as string)
      return
    }
    if (!error || !/duplicate|unique/i.test(error.message)) {
      refusal = error?.message ?? 'no row'
      break
    }
  }
  throw new Error(`the bonus card of order ${order.order_number} could not be issued: ${refusal}`)
}

/**
 * Send the order's emails (and WhatsApp when enabled). Idempotent via stamps:
 *  - receipt_sent_at: the buyer's receipt + the internal notice, once, at purchase
 *  - email_sent_at:   the gift itself, to the recipient
 * `receiptOnly` is the purchase-time pass of a scheduled order: the buyer is
 * told now, the recipient on the chosen date.
 *
 * A card bought through the bag never sends its own receipt: the purchase gets
 * ONE receipt listing every card (orders/orderReceipt.ts). `forceReceipt` is
 * staff asking for a copy of this card's receipt anyway.
 */
export async function deliverOrder(
  orderId: string,
  // `emailOnly`: the emails that are owed, and no WhatsApp (the card page's
  // "Reenviar correo").
  opts: { receiptOnly?: boolean; forceReceipt?: boolean; emailOnly?: boolean } = {}
): Promise<void> {
  const supabase = giftshopAdminClient()

  // "Nothing to send" is an answer: the order has no card yet. A read the
  // database did not answer is not that answer. Returning on it told the caller
  // the delivery was done, and a first run then finished its order with no gift
  // email and no receipt, which no pass of the cron sends later for an order
  // that is not scheduled. It throws instead, before the first email: the cron
  // keeps the order on its list (a first run leaves it paid, see fulfillOrder)
  // and the stamps make the pass that does read it send each email once.
  const { data: order, error: orderError } = await supabase
    .from('gc_orders')
    .select('*')
    .eq('id', orderId)
    .single()
  if (orderError || !order) {
    throw new Error(`order ${orderId} could not be read for its emails: ${orderError?.message ?? 'no row'}`)
  }
  if (!order.gift_card_id) return

  const { data: card, error: cardError } = await supabase
    .from('gift_cards')
    .select('serial, view_token, mindbody_barcode_id')
    .eq('id', order.gift_card_id)
    .single()
  if (cardError || !card) {
    throw new Error(
      `the card of order ${order.order_number} could not be read for its emails: ${cardError?.message ?? 'no row'}`
    )
  }
  if (!card.view_token) return

  const giftUrl = `${SITE_URL}/gift/${card.view_token}`
  const cardValueCents: number = order.face_value_cents ?? order.total_cents
  // Written like everywhere else: "$1,350", and "$138.03" for a card that is
  // not a whole amount (it used to be rounded to "$138").
  const amountLabel = usdWhole(cardValueCents)
  const itemName = order.item_name || 'Gift Card'
  const buyerName = order.buyer_name || 'Mimosa'
  // What the recipient reads as "from": the "De parte de" name when one was
  // typed, else the buyer exactly as before. The buyer's receipt and the staff
  // notice keep `buyerName`. (The order is read with select('*'), so an order
  // from a database without the column just has no from_name.)
  const senderName = order.from_name?.trim() ? shownSender(order) : buyerName

  const bagChild = isBagChildOrderNumber(order.order_number)
  const plan = deliveryPlan(order, { ...opts, orderLevelReceipt: bagChild })

  // The staff notice goes out with the buyer's receipt, once, to an address kept
  // in the shop settings. A pass that owes the receipt therefore sends nothing
  // when they cannot be read (the throw is before the first email), and the
  // next pass sends it all. A pass that owes no receipt only asks whether
  // WhatsApp delivery is on: "off" is a safe answer there, the cron's WhatsApp
  // pass sends that copy later.
  const settings = plan.sendReceipt ? await requireShopSettings() : await getShopSettings()

  // The receipt is where the buyer is told about the bonus card their purchase
  // earned, and it goes once. A bonus card that cannot be read is not "no
  // bonus": the pass stops here, before the first email like the reads above,
  // and the pass that does read it sends a receipt that names the card.
  let bonusLabel: string | null = null
  if (plan.sendReceipt && isEmailConfigured() && order.bonus_card_id) {
    const { data: bonus, error: bonusError } = await supabase
      .from('bonus_cards')
      .select('amount_cents, expires_at, serial')
      .eq('id', order.bonus_card_id)
      .single()
    if (bonusError || !bonus) {
      throw new Error(
        `the bonus card of order ${order.order_number} could not be read for its receipt: ${bonusError?.message ?? 'no row'}`
      )
    }
    bonusLabel =
      order.locale === 'en'
        ? `Your purchase earned a $${(bonus.amount_cents / 100).toFixed(0)} bonus card (${bonus.serial}), valid until ${validityMonthLabel(bonus.expires_at, 'en')}.`
        : `Tu compra ganó una bonus card de $${(bonus.amount_cents / 100).toFixed(0)} (${bonus.serial}), válida hasta ${validityMonthLabel(bonus.expires_at)}.`
  }

  if (plan.sendGift && isEmailConfigured()) {
    // Recipient email — ALWAYS when we have an address, even if the buyer
    // chose WhatsApp delivery: the gift card is a document the recipient
    // keeps, and email is the durable copy. WhatsApp remains additive.
    let giftOk = true
    if (order.recipient_email) {
      const mail = recipientGiftEmail({
        locale: order.locale || 'es',
        recipientName: order.recipient_name,
        buyerName: senderName,
        amountLabel,
        itemName,
        message: order.gift_message,
        giftUrl,
        treatments: order.item_kind === 'treatments' ? order.treatment_names ?? null : null,
        hideAmount: order.item_kind === 'treatments',
        // The filled-in picture of the card opens the email (only this one: the
        // receipts and the WhatsApp message are untouched). Treatment and
        // experience orders are certificates, the rest are gift cards.
        pictureUrl: `${giftUrl}/imagen`,
        pictureAlt: recipientPictureAlt(order.locale, order.item_kind, order.recipient_name),
        certificate: order.item_kind === 'treatments' || order.item_kind === 'experience',
        // "1 de 2" when the same person gets several cards from this purchase.
        position: bagChild ? await recipientPosition(supabase, order.order_number) : null,
      })
      const sentGift = await sendEmail({ to: order.recipient_email, ...mail, kind: 'gift' })
      giftOk = sentGift.ok
      if (!sentGift.ok) {
        console.error(`gift email for ${order.order_number} was not accepted:`, sentGift.error)
      }
    }
    // Self-delivery has nothing to send here: the buyer's receipt carries the card.
    if (giftOk) {
      await supabase
        .from('gc_orders')
        .update({ email_sent_at: new Date().toISOString() })
        .eq('id', orderId)
    }
  }

  if (plan.sendReceipt && isEmailConfigured()) {
    // A pick-up card's spa: its name for the receipt, its address for the spa
    // notice. Read only for a pick-up card; a failed read never holds the
    // receipt (it then says "el spa" and no spa notice goes).
    const spas = await pickupSpas(supabase, [order.pickup_config_id])
    const spa = order.pickup_config_id ? spas.get(order.pickup_config_id) : undefined
    // Buyer receipt — once, at purchase, also when the gift is scheduled.
    const receipt = orderReceiptEmail(
      buildSingleCardReceiptData({ order, card, bonusLabel, spaName: spa?.name, siteUrl: SITE_URL, now: new Date() })
    )
    const sent = await sendEmail({ to: order.buyer_email, ...receipt, kind: 'purchase' })
    if (sent.ok) {
      const { error: stampErr } = await supabase
        .from('gc_orders')
        .update({ receipt_sent_at: new Date().toISOString() })
        .eq('id', orderId)
      if (stampErr) {
        console.error('receipt_sent_at not stamped (migration 20261201 applied?):', stampErr.message)
      }
      // Internal notification, with the receipt so it also goes once. Bag
      // orders send theirs with the order receipt (one per purchase).
      if (settings.notify_email && !bagChild) {
        await sendEmail({
          to: settings.notify_email,
          subject: `Venta online: ${itemName} ${amountLabel} (${order.order_number})`,
          html: `<p>Comprador: ${esc(order.buyer_email)}<br/>Destinatario: ${esc(order.recipient_name)}<br/>Serial: ${card.serial}<br/>Mindbody: ${order.mindbody_status}${order.pickup_config_id ? `<br/>${esc(staffPickupLabel(spa?.name))}` : ''}</p>`,
        })
      }
      // The spa is told about a card to pick up there, when it has an address
      // (not again for a copy of the receipt staff asked for).
      if (!bagChild && !opts.forceReceipt) {
        await sendPickupNotices(pickupNotices({
          children: [order], cards: new Map([[order.gift_card_id, card]]), spas,
          orderNumber: order.order_number, buyerName: order.buyer_name, buyerEmail: order.buyer_email,
        }))
      }
    } else {
      console.error(`buyer receipt for ${order.order_number} was not accepted:`, sent.error)
    }
  }

  // The gift is not due yet (scheduled): WhatsApp waits with it. Nor does a
  // pass that was asked for the emails alone send one.
  if (opts.receiptOnly || opts.emailOnly) return

  // WhatsApp delivery via approved template (opt-in + flag + template approved).
  // One message for every kind of card: it states no amount, so a treatment
  // card goes out like any other (giftshop/whatsappMessage.ts).
  // One automatic attempt per order: an order that keeps the reason of a failed
  // attempt is left for staff, whose "Reenviar" clears the reason.
  if (
    !order.whatsapp_sent_at &&
    !order.whatsapp_error &&
    order.delivery_whatsapp &&
    order.recipient_phone &&
    settings.whatsapp_delivery_enabled &&
    isWatiConfigured()
  ) {
    // The order is marked as sent BEFORE the message leaves, and only by the
    // run that finds it unmarked. A second run at the same moment marks
    // nothing and sends nothing; a mark the database did not take means no
    // message, where a message sent and never marked would be sent again by
    // every run of the cron, to the same person.
    const { data: marked, error: markError } = await supabase
      .from('gc_orders')
      .update({ whatsapp_sent_at: new Date().toISOString() })
      .eq('id', orderId)
      .is('whatsapp_sent_at', null)
      .is('whatsapp_error', null)
      .select('id')
    if (markError) {
      console.error(`the WhatsApp of ${order.order_number} was not sent, the order could not be marked first:`, markError.message)
      return
    }
    if (!marked || marked.length === 0) return

    const parameters = giftWhatsappParameters({
      recipientName: order.recipient_name,
      buyerName: order.from_name?.trim() ? shownSender(order) : order.buyer_name,
      viewToken: card.view_token,
    })
    // Taken by WATI is "sent", not "arrived": a number that is not on WhatsApp
    // is accepted too, and the cron's delivery check finds that out and tells
    // the buyer (giftshop/whatsappDelivery.ts). Only a refusal fails here, and
    // WATI's reason for one is not in `error`. The card's link is the card, so
    // the values go to no log (`secret`). WATI is waited for ten seconds: the
    // order is already marked, and a send that never ended would leave it so.
    const failure = parameters
      ? whatsappSendFailure(
          await sendTemplateMessage(order.recipient_phone, GIFT_WHATSAPP_TEMPLATE, parameters, {
            secret: true,
            timeoutMs: GIFT_WHATSAPP_TIMEOUT_MS,
          })
        )
      : 'no recipient name'
    if (failure !== null) {
      const { error: unmarkError } = await supabase
        .from('gc_orders')
        .update({ whatsapp_sent_at: null, whatsapp_error: failure })
        .eq('id', orderId)
      if (unmarkError) {
        console.error(
          `the WhatsApp of ${order.order_number} failed (${failure}) and the order still reads as sent:`,
          unmarkError.message
        )
      }
      // Not silent: the buyer is told, once, and can send the card themselves.
      // A notice that cannot go now is sent by the cron (it never throws).
      await notifyWhatsappFailure(supabase, orderId)
      // And the spa, when the reason is not the number (it never throws).
      await alertSpaOfWhatsappFailure(order.order_number, failure)
    }
  }
}
