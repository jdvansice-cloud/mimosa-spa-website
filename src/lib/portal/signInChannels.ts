export interface SignInChannels {
  email: string | null
  phone: string | null
}

/**
 * Where a page may offer to send a sign-in code after the registration form
 * (the answer of POST /api/mindbody/auth, action `register`).
 *
 * A client just created carries the email and the phone that were typed, so
 * either proves it. A client that already existed is linked only on an address
 * Mindbody already has (lib/portal/clientLink.ts), so a code to a typed email
 * would be accepted and then link nothing: it is not offered. The typed phone
 * still is when the record has no mobile phone, since it may be the record's
 * home phone, which the answer does not carry.
 */
export function channelsAfterRegistration(
  found: { existingClient?: boolean; client: { Email?: string | null; MobilePhone?: string | null } },
  typed: { email: string; phone: string }
): SignInChannels {
  return {
    email: found.client.Email || (found.existingClient ? null : typed.email),
    phone: found.client.MobilePhone || typed.phone,
  }
}
