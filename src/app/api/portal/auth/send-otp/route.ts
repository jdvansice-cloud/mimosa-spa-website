import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { sendOtpCode } from '@/lib/booking/wati'
import { newPhoneCode } from '@/lib/portal/phoneCode'
import { isSendableWhatsAppNumber, whatsAppNumber } from '@/lib/portal/phones'

/** Codes one phone can be sent in an hour. Each code gets five tries (lib/portal/phoneCode.ts). */
const MAX_CODES_PER_HOUR = 5

// What the visitor reads when no code went out. The sign-in pages show this
// route's `error` as it comes, so it is written for the visitor: what
// happened and what to do next, never the sender's own reason.
const NUMBER_CANNOT_RECEIVE =
  'Ese número no puede recibir el código por WhatsApp. Revisa que esté completo (un celular de Panamá tiene 8 dígitos) o usa tu correo.'
const CODE_NOT_SENT =
  'No pudimos enviar el código por WhatsApp. Intenta de nuevo en unos minutos o usa tu correo.'

function getServiceClient() {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )
}

/**
 * POST /api/portal/auth/send-otp
 * Sends a WhatsApp OTP code to the given phone number.
 * Email OTP is sent client-side via supabase.auth.signInWithOtp.
 *
 * Body: { phone: string, clientId: number, clientName: string }
 * Returns: { success: true }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { phone, clientId, clientName } = body

    if (!phone || !clientId || !clientName) {
      return NextResponse.json(
        { error: 'phone, clientId y clientName son requeridos' },
        { status: 400 }
      )
    }

    // The number the code is delivered to, written one way: it is what the
    // code is kept under, counted by and compared with.
    const normalizedPhone = whatsAppNumber(phone)
    // A number the sender would refuse (a digit missing, the 6000-0000 the
    // desks type for "no phone"): said here, before a code is stored or
    // counted. It used to reach the sender, and the visitor read its reason
    // ("placeholder phone") under a 500. The log names the client, not the
    // number.
    if (!isSendableWhatsAppNumber(normalizedPhone)) {
      // The id comes from the page: only its digits go to the log.
      const client = String(clientId).replace(/\D/g, '').slice(0, 12) || 'unknown'
      console.warn(`OTP not sent: the phone given for Mindbody client ${client} cannot receive WhatsApp`)
      return NextResponse.json({ error: NUMBER_CANNOT_RECEIVE }, { status: 400 })
    }

    const serviceClient = getServiceClient()

    // Rate limit: reject if a valid (unused, unexpired) code was sent in the last 60 seconds
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000).toISOString()
    const { data: recentCode } = await serviceClient
      .from('phone_verifications')
      .select('id')
      .eq('phone', normalizedPhone)
      .eq('used', false)
      .gt('expires_at', new Date().toISOString())
      .gt('created_at', oneMinuteAgo)
      .limit(1)
      .single()

    if (recentCode) {
      return NextResponse.json(
        { error: 'Ya se envió un código recientemente. Espera un momento antes de intentar de nuevo.' },
        { status: 429 }
      )
    }

    // No more than a handful of codes an hour: without this, the five tries a
    // code gets could be had again and again by asking for a new one.
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: sentThisHour, error: countError } = await serviceClient
      .from('phone_verifications')
      .select('id', { count: 'exact', head: true })
      .eq('phone', normalizedPhone)
      .gt('created_at', oneHourAgo)

    if (countError) {
      console.error('Failed to count recent OTP codes:', countError)
      return NextResponse.json({ error: 'Error al generar código' }, { status: 500 })
    }
    if ((sentThisHour ?? 0) >= MAX_CODES_PER_HOUR) {
      console.warn('OTP hourly limit reached for a phone')
      return NextResponse.json(
        { error: 'Demasiados códigos solicitados. Intenta de nuevo en una hora o escríbenos por WhatsApp.' },
        { status: 429 }
      )
    }

    // Invalidate any existing unused codes for this phone
    await serviceClient
      .from('phone_verifications')
      .update({ used: true })
      .eq('phone', normalizedPhone)
      .eq('used', false)

    const otpCode = newPhoneCode()
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

    // Store the OTP code. The token only has to be different for every row.
    const { data: stored, error: insertError } = await serviceClient
      .from('phone_verifications')
      .insert({
        token: `otp_${randomUUID()}`,
        phone: normalizedPhone,
        client_id: String(clientId),
        client_name: clientName,
        otp_code: otpCode,
        expires_at: expiresAt,
        used: false,
      })
      .select('id')
      .single<{ id: string }>()

    if (insertError || !stored) {
      console.error('Failed to store OTP:', insertError)
      return NextResponse.json(
        { error: 'Error al generar código' },
        { status: 500 }
      )
    }

    // Counted again now that the code is stored: requests made at the same
    // moment all read "under the limit" above, before any of them had stored
    // its code. Whoever is over the limit now takes its own code back and
    // sends nothing.
    const { count: storedThisHour, error: recountError } = await serviceClient
      .from('phone_verifications')
      .select('id', { count: 'exact', head: true })
      .eq('phone', normalizedPhone)
      .gt('created_at', oneHourAgo)

    if (recountError || (storedThisHour ?? 0) > MAX_CODES_PER_HOUR) {
      await serviceClient.from('phone_verifications').update({ used: true }).eq('id', stored.id)
      if (recountError) {
        console.error('Failed to count recent OTP codes:', recountError)
        return NextResponse.json({ error: 'Error al generar código' }, { status: 500 })
      }
      console.warn('OTP hourly limit reached for a phone')
      return NextResponse.json(
        { error: 'Demasiados códigos solicitados. Intenta de nuevo en una hora o escríbenos por WhatsApp.' },
        { status: 429 }
      )
    }

    // Send via WhatsApp (Authentication template only takes the code — no client name)
    const watiResult = await sendOtpCode(normalizedPhone, otpCode)

    if (!watiResult.result) {
      const watiError = watiResult.error || 'unknown'
      // The log names the client by the Mindbody id the page sent (its digits
      // only), never by the number; WATI's reason is kept, without the number
      // in case it repeats it.
      const client = String(clientId).replace(/\D/g, '').slice(0, 12) || 'unknown'
      const reason = [normalizedPhone, normalizedPhone.slice(-8)]
        .filter((n) => n.length >= 7)
        .reduce((text, n) => text.split(n).join('[number]'), String(watiError))
      console.error(`Failed to send WhatsApp OTP for Mindbody client ${client}:`, { error: reason })

      // Invalidate the stored code so the user can retry immediately
      await serviceClient
        .from('phone_verifications')
        .update({ used: true })
        .eq('phone', normalizedPhone)
        .eq('otp_code', otpCode)

      if (watiError === 'WATI not configured') {
        return NextResponse.json(
          { error: 'WhatsApp no está configurado en el servidor. Contacta al administrador.' },
          { status: 500 }
        )
      }

      // The reason is in the log line above; the visitor is told what to do.
      return NextResponse.json({ error: CODE_NOT_SENT }, { status: 500 })
    }

    return NextResponse.json({ success: true })

  } catch (error) {
    console.error('Send OTP error:', error)
    return NextResponse.json(
      { error: 'Error interno al enviar código' },
      { status: 500 }
    )
  }
}
