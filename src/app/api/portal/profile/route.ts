import { NextRequest, NextResponse } from 'next/server'
import {
  getClientWithCustomFields,
  searchClients,
  updateClient,
  getCustomClientFields,
  type UpdateClientData
} from '@/lib/booking/mindbody'
import { sanitizeError } from '@/lib/booking/constants'
import { authorizeOwnClient } from '@/lib/portal/ownClient'

// GET /api/portal/profile - Get client profile information with custom fields
// Requires a session, and only for the caller's own Mindbody client.
export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams
    const includeCustomFields = searchParams.get('includeCustomFields') === 'true'

    const access = await authorizeOwnClient(searchParams.get('clientId'))
    if (!access.ok) return access.response
    const clientId = String(access.clientId)

    // Get client with custom fields
    const client = await getClientWithCustomFields(clientId)

    if (!client) {
      console.warn('Portal profile - No client found for ID:', clientId)
      return NextResponse.json(
        { error: 'Cliente no encontrado' },
        { status: 404 }
      )
    }

    // Optionally get custom field definitions
    let customFieldDefinitions = null
    if (includeCustomFields) {
      customFieldDefinitions = await getCustomClientFields()
    }

    // Ensure Id is a number for consistency with MindbodyClient type
    // Mindbody API returns Id as string, but our types expect number
    const normalizedClient = {
      ...client,
      Id: typeof client.Id === 'string' ? parseInt(client.Id, 10) : client.Id
    }

    return NextResponse.json({
      client: normalizedClient,
      customFieldDefinitions
    })

  } catch (error) {
    console.error('Portal profile error:', error)
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}

// PUT /api/portal/profile - Update client profile
// Requires a session, and only for the caller's own Mindbody client.
export async function PUT(request: NextRequest) {
  try {
    // A body that cannot be read names no client: 401 without a session, 400 with one.
    const body = await request.json().catch(() => null)
    const { clientId, updates } = body ?? {}

    const access = await authorizeOwnClient(clientId)
    if (!access.ok) return access.response

    if (!updates || Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: 'No se proporcionaron datos para actualizar' },
        { status: 400 }
      )
    }

    // Build update data. The id goes last: an `Id` among the changes must not
    // point the update at another client.
    const updateData: UpdateClientData = {
      ...updates,
      Id: String(access.clientId)
    }

    // Update client in Mindbody
    const updatedClient = await updateClient(updateData)

    return NextResponse.json({
      success: true,
      client: updatedClient
    })

  } catch (error) {
    console.error('Portal profile update error:', error)
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}

// POST /api/portal/profile - Login/authenticate client by email or phone
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { identifier } = body // email or phone

    if (!identifier) {
      return NextResponse.json(
        { error: 'Se requiere correo electrónico o teléfono' },
        { status: 400 }
      )
    }

    // Search for client
    const clients = await searchClients(identifier)

    if (clients.length === 0) {
      return NextResponse.json(
        { error: 'No se encontró ningún cliente con esta información' },
        { status: 404 }
      )
    }

    // If multiple clients found, let the user select
    if (clients.length > 1) {
      return NextResponse.json({
        multiple: true,
        clients: clients.map(c => ({
          Id: c.Id,
          FirstName: c.FirstName,
          LastName: c.LastName,
          Email: c.Email ? `${c.Email.slice(0, 3)}***${c.Email.slice(c.Email.indexOf('@'))}` : null,
          MobilePhone: c.MobilePhone ? `***${c.MobilePhone.slice(-4)}` : null
        }))
      })
    }

    // Single client found - return full info
    const client = clients[0]

    return NextResponse.json({
      success: true,
      client: {
        Id: client.Id,
        FirstName: client.FirstName,
        LastName: client.LastName,
        Email: client.Email,
        MobilePhone: client.MobilePhone
      }
    })

  } catch (error) {
    console.error('Portal login error:', error)
    return NextResponse.json(
      { error: sanitizeError(error) },
      { status: 500 }
    )
  }
}
