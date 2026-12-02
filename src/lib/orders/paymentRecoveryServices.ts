// The real services behind payment recovery (see paymentRecovery.ts). Kept
// apart so the recovery logic can be tested without Mindbody, Tilopay or mail.

import { consultTilopayOrder, tilopayLogin } from '@/lib/payments/tilopay'
import { sendEmail } from '@/lib/email/resend'
import { getShopSettings } from '@/lib/giftshop/data'
import { fulfillOrder, tenderNameFor } from '@/lib/giftshop/fulfillment'
import { SITE_URL } from '@/lib/nav'
import { runPaidOrderPipeline } from './pipeline'
import type { RecoveryServices } from './paymentRecovery'

/**
 * One set per request or cron run: it logs in to Tilopay once and reuses the
 * token for every order it asks about. `origin` is the deployment origin the
 * pipeline uses for its internal API calls.
 */
export function recoveryServices(origin: string): RecoveryServices {
  let token: Promise<string> | null = null
  return {
    async consult(orderNumber) {
      try {
        token ??= tilopayLogin()
        const answer = await consultTilopayOrder(orderNumber, await token)
        if (!answer.ok) token = null // a refused token is not reused
        return answer
      } catch (e) {
        token = null
        return { ok: false, error: e instanceof Error ? e.message : 'Tilopay login failed' }
      }
    },

    // Internal address only (gc_shop_settings.notify_email), the same one the
    // "Venta online" notice goes to. Never the buyer.
    async notify(email) {
      const { notify_email } = await getShopSettings()
      if (!notify_email) {
        console.error('ALARM: payment notice has nowhere to go (gc_shop_settings.notify_email is empty):', email.subject)
        return false
      }
      const sent = await sendEmail({ to: notify_email, ...email })
      if (!sent.ok) console.error('ALARM: payment notice was not accepted:', email.subject, sent.error)
      return sent.ok
    },

    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    runPipeline: (orderId) => runPaidOrderPipeline(orderId, origin),
    fulfill: fulfillOrder,
    tenderFor: tenderNameFor,
    siteUrl: SITE_URL,
    now: () => new Date(),
  }
}
