import { NextRequest, NextResponse } from 'next/server'
import { searchClients, addClient } from '@/lib/booking/mindbody'
import {
  phoneNumbersMatch,
  sanitizeError,
  ERROR_MESSAGES,
  validateRequired
} from '@/lib/booking/constants'
import {
  checkRateLimit,
  getClientIdentifier,
  createRateLimitHeaders,
  RATE_LIMIT_AUTH
} from '@/lib/booking/rate-limit'
import { isSendableWhatsAppNumber } from '@/lib/portal/phones'

/** What the page shows beside the email box when it asks for one (`needsEmail`). */
const EMAIL_NEEDED = 'Necesitamos tu correo para crear tu cuenta.'

// POST /api/mindbody/auth - Client lookup
export async function POST(request: NextRequest) {
  // Apply rate limiting
  const clientIdentifier = getClientIdentifier(request)
  const rateLimitResult = checkRateLimit(`auth:${clientIdentifier}`, RATE_LIMIT_AUTH)

  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: 'Demasiados intentos. Por favor espera un momento.' },
      {
        status: 429,
        headers: createRateLimitHeaders(rateLimitResult)
      }
    )
  }

  try {
    // Check if Mindbody is configured
    if (!process.env.MINDBODY_API_KEY || !process.env.MINDBODY_SITE_ID) {
      console.error('Mindbody configuration missing:', {
        hasApiKey: !!process.env.MINDBODY_API_KEY,
        hasSiteId: !!process.env.MINDBODY_SITE_ID,
      })
      return NextResponse.json(
        { error: ERROR_MESSAGES.GENERIC_ERROR },
        { status: 503 }
      )
    }

    const body = await request.json()
    const { searchText, searchType, action } = body

    if (!searchText) {
      return NextResponse.json(
        { error: 'Ingresa tu correo o teléfono' },
        { status: 400 }
      )
    }

    // Handle registration
    if (action === 'register') {
      const { firstName, lastName, email, phone, birthDate, gender } = body
      // The email is optional: a WhatsApp sign-in asks only for the name. The
      // phone is not (confirmations go by WhatsApp).
      const hasEmail = typeof email === 'string' && email.trim() !== ''

      // Validate required fields
      const validation = validateRequired(
        { firstName, lastName, phone },
        ['firstName', 'lastName', 'phone']
      )

      if (!validation.valid) {
        return NextResponse.json(
          { error: 'Por favor completa todos los campos requeridos' },
          { status: 400 }
        )
      }

      // Basic email validation
      if (hasEmail && (!email.includes('@') || !email.includes('.'))) {
        return NextResponse.json(
          { error: ERROR_MESSAGES.INVALID_EMAIL },
          { status: 400 }
        )
      }

      // Basic phone validation (at least 8 digits)
      const phoneDigits = phone.replace(/\D/g, '')
      if (phoneDigits.length < 8) {
        return NextResponse.json(
          { error: ERROR_MESSAGES.INVALID_PHONE },
          { status: 400 }
        )
      }

      // A phone that cannot take the WhatsApp code (a landline, a digit
      // missing) leaves the email as the only way to sign in: without one, the
      // client created here could never get a code, and every new try would
      // find this record again. Asked before anything is looked up or made.
      if (!hasEmail && !isSendableWhatsAppNumber(phone)) {
        return NextResponse.json({ error: EMAIL_NEEDED, needsEmail: true }, { status: 400 })
      }

      // 1. Search by email — exact match (when one was given)
      try {
        const byEmail = hasEmail ? await searchClients(email) : []
        const emailMatch = byEmail.find(c =>
          c.Email?.toLowerCase() === email.toLowerCase()
        )
        if (emailMatch) {
          // The log names a client by their Mindbody id, never by email, phone or name.
          console.log('Found existing client by email:', emailMatch.Id)
          return NextResponse.json({
            success: true,
            client: {
              Id: emailMatch.Id,
              FirstName: emailMatch.FirstName,
              LastName: emailMatch.LastName,
              Email: emailMatch.Email,
              MobilePhone: emailMatch.MobilePhone,
            },
            existingClient: true,
          })
        }
      } catch (lookupError) {
        console.error('Email lookup failed:', lookupError)
      }

      // 2. Search by phone — normalized match
      try {
        const byPhone = await searchClients(phone)
        const phoneMatch = byPhone.find(c => {
          const mobileMatch = c.MobilePhone && phoneNumbersMatch(c.MobilePhone, phone)
          const homeMatch = c.HomePhone && phoneNumbersMatch(c.HomePhone, phone)
          return mobileMatch || homeMatch
        })
        if (phoneMatch) {
          console.log('Found existing client by phone:', phoneMatch.Id)
          return NextResponse.json({
            success: true,
            client: {
              Id: phoneMatch.Id,
              FirstName: phoneMatch.FirstName,
              LastName: phoneMatch.LastName,
              Email: phoneMatch.Email,
              MobilePhone: phoneMatch.MobilePhone,
            },
            existingClient: true,
          })
        }
      } catch (lookupError) {
        console.error('Phone lookup failed:', lookupError)
      }

      // 3. No existing client found — create new
      try {
        console.log('No existing client found, creating a new one')
        const client = await addClient({
          FirstName: firstName,
          LastName: lastName,
          ...(hasEmail ? { Email: email } : {}),
          MobilePhone: phone,
          BirthDate: birthDate,
          Gender: gender,
        })
        console.log('Client created:', client.Id)
        return NextResponse.json({
          success: true,
          client: {
            Id: client.Id,
            FirstName: client.FirstName,
            LastName: client.LastName,
            Email: client.Email,
            MobilePhone: client.MobilePhone,
          },
        })
      } catch (createError) {
        const errorMessage = createError instanceof Error ? createError.message : String(createError)
        const duplicate = /duplicate client/i.test(errorMessage)

        // Mindbody refused a client without an email because of the email
        // (the business requires one): the page asks for it and tries again.
        // The sign-in working, not a failure (owner, Dec 11 2026): a 400 and
        // an info line. Any other refusal, or an outage, is shown as it is.
        if (!duplicate && !hasEmail && /email|correo/i.test(errorMessage)) {
          console.log('Client creation: Mindbody wants an email first; the page asks for it')
          return NextResponse.json(
            { error: ERROR_MESSAGES.REGISTRATION_FAILED, details: errorMessage, needsEmail: true },
            { status: 400 }
          )
        }
        console.error('Client creation failed:', { message: errorMessage })

        // Mindbody says the client already exists. This happens when the
        // email/phone lookups above failed transiently (e.g. Mindbody 500s)
        // and we fell through to creation. Retry the lookups once — if we can
        // find the existing record now, log the user into it instead of erroring.
        if (duplicate) {
          try {
            const byEmail = hasEmail ? await searchClients(email) : []
            const emailMatch = byEmail.find(c =>
              c.Email?.toLowerCase() === email.toLowerCase()
            )
            const byPhone = emailMatch ? [] : await searchClients(phone)
            const phoneMatch = byPhone.find(c => {
              const mobileMatch = c.MobilePhone && phoneNumbersMatch(c.MobilePhone, phone)
              const homeMatch = c.HomePhone && phoneNumbersMatch(c.HomePhone, phone)
              return mobileMatch || homeMatch
            })
            const match = emailMatch || phoneMatch
            if (match) {
              console.log('Duplicate-client recovery: found existing client', match.Id)
              return NextResponse.json({
                success: true,
                client: {
                  Id: match.Id,
                  FirstName: match.FirstName,
                  LastName: match.LastName,
                  Email: match.Email,
                  MobilePhone: match.MobilePhone,
                },
                existingClient: true,
              })
            }
          } catch (retryError) {
            console.error('Duplicate-client recovery lookup failed:', retryError)
          }

          return NextResponse.json(
            {
              error: 'Ya existe una cuenta con estos datos. Intenta iniciar sesión con tu número de teléfono o correo, o contáctanos por WhatsApp.',
              duplicateClient: true,
            },
            { status: 409 }
          )
        }

        return NextResponse.json(
          { error: ERROR_MESSAGES.REGISTRATION_FAILED, details: errorMessage },
          { status: 500 }
        )
      }
    }

    // Search for clients
    const clients = await searchClients(searchText)

    // Filter based on search type for accuracy
    let filteredClients = clients

    if (searchType === 'email') {
      // Exact email match (case-insensitive)
      filteredClients = clients.filter(c =>
        c.Email?.toLowerCase() === searchText.toLowerCase()
      )
    } else if (searchType === 'phone') {
      // Use improved phone matching from constants
      filteredClients = clients.filter(c => {
        const mobileMatch = c.MobilePhone && phoneNumbersMatch(c.MobilePhone, searchText)
        const homeMatch = c.HomePhone && phoneNumbersMatch(c.HomePhone, searchText)
        return mobileMatch || homeMatch
      })
    }

    return NextResponse.json({
      clients: filteredClients.map(c => ({
        Id: c.Id,
        FirstName: c.FirstName,
        LastName: c.LastName,
        Email: c.Email,
        MobilePhone: c.MobilePhone,
      })),
      count: filteredClients.length
    })

  } catch (error) {
    console.error('Client lookup error:', error)
    // Use sanitized error - never expose stack traces
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}
