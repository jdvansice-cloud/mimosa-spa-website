// ===========================================
// MINDBODY API UTILITY
// Server-side only - handles token management
// ===========================================

import type { MindbodyTokenResponse } from '@/types/booking'
import type { PanelStaff } from '@/lib/bookingPanel/types'
import { ITBM_TAX_RATE, PROGRAM_NAMES as SHARED_PROGRAM_NAMES } from './constants'
import { fieldNamesForLog, mindbodyBodyForLog, mindbodyPathForLog } from './mindbodyLog'

// Environment variables (server-side only)
const MINDBODY_API_KEY = process.env.MINDBODY_API_KEY
const MINDBODY_SITE_ID = process.env.MINDBODY_SITE_ID
const MINDBODY_API_URL = process.env.MINDBODY_API_URL || 'https://api.mindbodyonline.com/public/v6'
const MINDBODY_USERNAME = process.env.MINDBODY_USERNAME || '_mindbody_api'
const MINDBODY_PASSWORD = process.env.MINDBODY_PASSWORD || '_mindbody_api'

// Validate environment variables
function validateConfig() {
  if (!MINDBODY_API_KEY) {
    throw new Error('MINDBODY_API_KEY is not configured. Please add it to Vercel Environment Variables.')
  }
  if (!MINDBODY_SITE_ID) {
    throw new Error('MINDBODY_SITE_ID is not configured. Please add it to Vercel Environment Variables.')
  }
}

// Token cache
let cachedToken: string | null = null
let tokenExpiry: number | null = null

// ===========================================
// TOKEN MANAGEMENT
// ===========================================

async function getAccessToken(): Promise<string> {
  // Validate config first
  validateConfig()

  // Check if we have a valid cached token
  if (cachedToken && tokenExpiry && Date.now() < tokenExpiry) {
    return cachedToken
  }

  // Request new token with up to 3 attempts for transient 5xx/timeout errors
  const maxAttempts = 3
  let lastError: Error | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(`${MINDBODY_API_URL}/usertoken/issue`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Api-Key': MINDBODY_API_KEY!,
          'SiteId': MINDBODY_SITE_ID!,
        },
        body: JSON.stringify({
          Username: MINDBODY_USERNAME,
          Password: MINDBODY_PASSWORD,
        }),
      })

      if (!response.ok) {
        const errorText = await response.text()
        // Only retry on server-side errors (5xx); fail immediately on 4xx
        if (response.status >= 500 && attempt < maxAttempts) {
          console.warn(`Mindbody token attempt ${attempt} failed (${response.status}), retrying...`)
          await new Promise(resolve => setTimeout(resolve, attempt * 1000))
          continue
        }
        console.error('Mindbody token error:', {
          status: response.status,
          statusText: response.statusText,
          body: errorText,
          apiKeyPrefix: MINDBODY_API_KEY?.substring(0, 8),
          siteId: MINDBODY_SITE_ID,
        })
        throw new Error(`Failed to get Mindbody token: ${response.status} - ${errorText}`)
      }

      const data: MindbodyTokenResponse = await response.json()

      // Cache token (expires in 1 hour, refresh at 50 minutes)
      cachedToken = data.AccessToken
      tokenExpiry = Date.now() + (50 * 60 * 1000)

      return cachedToken
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
      if (attempt < maxAttempts) {
        console.warn(`Mindbody token attempt ${attempt} threw, retrying...`, lastError.message)
        await new Promise(resolve => setTimeout(resolve, attempt * 1000))
      }
    }
  }

  throw lastError ?? new Error('Failed to get Mindbody token after retries')
}

// Export token getter for test/debug endpoints
export async function getMindbodyToken(): Promise<MindbodyTokenResponse | null> {
  validateConfig()
  
  const response = await fetch(`${MINDBODY_API_URL}/usertoken/issue`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Api-Key': MINDBODY_API_KEY!,
      'SiteId': MINDBODY_SITE_ID!,
    },
    body: JSON.stringify({
      Username: MINDBODY_USERNAME,
      Password: MINDBODY_PASSWORD,
    }),
  })
  
  if (!response.ok) {
    return null
  }
  
  return response.json()
}

// ===========================================
// API REQUEST HELPER
// ===========================================

type ParamValue = string | number | boolean | undefined | number[] | string[]

interface MindbodyRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: Record<string, unknown>
  params?: Record<string, ParamValue>
  /**
   * A refusal the caller expects and handles as an ordinary answer: written as
   * an info line instead of an error line. It is thrown all the same.
   */
  expectedRefusal?: (status: number, errorText: string) => boolean
}

export async function mindbodyRequest<T>(
  endpoint: string,
  options: MindbodyRequestOptions = {}
): Promise<T> {
  const { method = 'GET', body, params, expectedRefusal } = options

  // GET requests retry on transient 5xx (safe — no side effects)
  // POST/PUT/DELETE do not retry to avoid double-booking or duplicate writes
  const maxAttempts = method === 'GET' ? 3 : 1

  // Build URL with query params
  let url = `${MINDBODY_API_URL}${endpoint}`
  if (params) {
    const searchParams = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        if (Array.isArray(value)) {
          value.forEach(v => searchParams.append(key, String(v)))
        } else {
          searchParams.append(key, String(value))
        }
      }
    })
    const queryString = searchParams.toString()
    if (queryString) url += `?${queryString}`
  }

  // The log names the request without the personal values of its query (a
  // client search carries an email or a phone): see mindbodyLog.ts.
  const requestForLog = `${method} ${mindbodyPathForLog(url.slice(MINDBODY_API_URL.length))}`

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Get access token (re-fetched each attempt in case the previous token was stale)
    const token = await getAccessToken()

    // One line per attempt, written when Mindbody has answered: what was
    // asked, the status and how long it took.
    const startedAt = Date.now()
    const attemptForLog = attempt > 1 ? ` (attempt ${attempt})` : ''
    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Api-Key': MINDBODY_API_KEY!,
          'SiteId': MINDBODY_SITE_ID!,
          'Authorization': `Bearer ${token}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      })
    } catch (error) {
      console.error(
        `Mindbody API request: ${requestForLog} → no answer after ${Date.now() - startedAt} ms${attemptForLog}:`,
        error instanceof Error ? error.message : error
      )
      throw error
    }
    console.log(`Mindbody API request: ${requestForLog} → ${response.status} in ${Date.now() - startedAt} ms${attemptForLog}`)

    if (!response.ok) {
      const errorText = await response.text()
      const isHtml = errorText.trim().startsWith('<')
      const errorDetail = isHtml ? response.statusText || 'Server error' : errorText

      // Retry transient 5xx on GET requests
      if (response.status >= 500 && attempt < maxAttempts) {
        console.warn(`Mindbody API ${response.status} on ${endpoint} (attempt ${attempt}/${maxAttempts}), retrying in ${attempt}s…`)
        await new Promise(resolve => setTimeout(resolve, attempt * 1000))
        continue
      }

      const expected = !isHtml && expectedRefusal?.(response.status, errorText) === true
      ;(expected ? console.log : console.error)(`Mindbody API ${expected ? 'refused, as expected' : 'error'}: ${response.status}`, {
        endpoint,
        method,
        // The shape of what was sent, with its ids and amounts; never a name,
        // an email, a phone or a note.
        body: body ? JSON.stringify(mindbodyBodyForLog(body)) : undefined,
        errorText: isHtml ? `[HTML ${response.status} page]` : errorText,
      })
      throw new Error(`Mindbody API error: ${response.status} - ${errorDetail}`)
    }

    return response.json()
  }

  // Unreachable but satisfies TypeScript
  throw new Error(`Mindbody API: all ${maxAttempts} attempts failed for ${endpoint}`)
}

// ===========================================
// API METHODS
// ===========================================

// Client lookup by email or phone
export async function searchClients(searchText: string) {
  interface ClientsResponse {
    Clients: Array<{
      Id: number
      FirstName: string
      LastName: string
      Email: string
      MobilePhone: string
      HomePhone?: string
      BirthDate?: string
      Gender?: string
    }>
  }
  
  const response = await mindbodyRequest<ClientsResponse>('/client/clients', {
    params: { searchText }
  })
  
  return response.Clients || []
}

// Paged client listing — used by the lifecycle cron to mirror clients into
// Supabase (Mindbody cannot filter clients by birthdate).
export interface MindbodyClientSummary {
  Id: string
  FirstName: string | null
  LastName: string | null
  Email: string | null
  MobilePhone: string | null
  BirthDate: string | null
  CreationDate: string | null
  Active?: boolean
  /** The client's "send me promotional emails" box in Mindbody; the mailer reads only a false as a "no". */
  SendPromotionalEmails?: boolean
}

export async function getClients(params: {
  lastModifiedDate?: string // ISO, filters to clients created/updated since
  limit?: number
  offset?: number
} = {}) {
  interface ClientsPageResponse {
    Clients: MindbodyClientSummary[]
    PaginationResponse?: { RequestedLimit: number; RequestedOffset: number; PageSize: number; TotalResults: number }
  }
  const response = await mindbodyRequest<ClientsPageResponse>('/client/clients', {
    params: {
      ...(params.lastModifiedDate ? { LastModifiedDate: params.lastModifiedDate } : {}),
      limit: params.limit ?? 200,
      offset: params.offset ?? 0,
    },
  })
  return {
    clients: response.Clients || [],
    pagination: response.PaginationResponse,
  }
}

/**
 * Whether a refusal of /client/addclient asks for the email alone, as Mindbody
 * writes it: `{"Error":{"Message":"The following are required: Email","Code":"MissingRequiredFields"}}`.
 */
function wantsOnlyEmail(errorText: string): boolean {
  try {
    const e = (JSON.parse(errorText) as { Error?: { Message?: unknown; Code?: unknown } })?.Error
    if (e?.Code !== 'MissingRequiredFields' || typeof e.Message !== 'string') return false
    const fields = e.Message.replace(/^.*required:\s*/i, '').split(/\s*,\s*/).filter(Boolean)
    return fields.length === 1 && fields[0].toLowerCase() === 'email'
  } catch {
    return false
  }
}

// Register new client
export async function addClient(clientData: {
  FirstName: string
  LastName: string
  /** Left out for a client registered by WhatsApp without one. */
  Email?: string
  MobilePhone: string
  BirthDate?: string
  Gender?: string
  AddressLine1?: string
  ReferredBy?: string
}) {
  interface AddClientResponse {
    Client: {
      Id: number
      FirstName: string
      LastName: string
      Email: string
      MobilePhone: string
    }
    Error?: {
      Message: string
      Code: string
    }
  }

  // Add required fields with defaults if not provided
  // These fields are configured as required by the business in Mindbody
  const requestData = {
    ...clientData,
    AddressLine1: clientData.AddressLine1 || 'Panamá', // Default address
    ReferredBy: clientData.ReferredBy || 'Website', // Default referral source
    Gender: clientData.Gender || 'Female', // Default gender (spa clientele)
  }

  // Mindbody API expects the client fields directly at the root level.
  // The log says which fields went, not what they hold.
  console.log(`addClient - Sending to Mindbody: fields ${fieldNamesForLog(requestData)}`)

  const response = await mindbodyRequest<AddClientResponse>('/client/addclient', {
    method: 'POST',
    body: requestData,
    // The business requires an email for every new client. One sent without
    // (WhatsApp sign-in) is refused, and the page then asks for it: expected.
    expectedRefusal: (status, text) => !clientData.Email && status === 400 && wantsOnlyEmail(text),
  })

  // Check for error in response
  if (response.Error) {
    console.error('Mindbody addClient error:', response.Error)
    throw new Error(`Mindbody API error: ${response.Error.Message || response.Error.Code || 'Unknown error'}`)
  }

  if (!response.Client) {
    console.error(`Mindbody addClient - No client in response: fields ${fieldNamesForLog(response)}`)
    throw new Error('Mindbody API did not return a client')
  }

  // The answer is the client's whole record: the log keeps its id.
  console.log(`addClient - Mindbody response: client ${response.Client.Id}`)

  return response.Client
}

// Get locations
export async function getLocations() {
  interface LocationsResponse {
    Locations: Array<{
      Id: number
      Name: string
      Address: string
      Address2?: string
      City: string
      StateProvCode: string
      PostalCode: string
      Phone: string
    }>
  }
  
  const response = await mindbodyRequest<LocationsResponse>('/site/locations')
  return response.Locations || []
}

// ===========================================
// SERVICE HELPERS
// ===========================================

// Get Spanish category name from ProgramId
function getSpanishCategory(programId: number | undefined): string {
  if (programId && SHARED_PROGRAM_NAMES[programId]) {
    return SHARED_PROGRAM_NAMES[programId]
  }
  return 'General'
}

// ===========================================
// ITBM TAX REMOVAL HELPER
// Mindbody prices include 7% ITBM tax
// We remove it for display, calculate in cart
// Uses ITBM_TAX_RATE from constants.ts
// ===========================================

function removeTaxFromPrice(priceWithTax: number): number {
  // Formula: priceWithoutTax = priceWithTax / (1 + taxRate)
  if (!priceWithTax || priceWithTax <= 0) return 0
  return Math.round(priceWithTax / (1 + ITBM_TAX_RATE))
}

// ===========================================
// DURATION PARSING HELPER
// Extract duration from service name (e.g., "Baño de Luna - 120 min")
// ===========================================
function parseDurationFromName(name: string): number {
  // Match patterns like "120 min", "60min", "90 mins", "45 minutos"
  const patterns = [
    /(\d+)\s*min(?:utos?|s)?/i,  // "120 min", "60 minutos", "45 mins"
    /(\d+)\s*(?:hr|hora)s?/i,    // "1 hr", "2 horas" (convert to minutes)
  ]
  
  for (const pattern of patterns) {
    const match = name.match(pattern)
    if (match) {
      const value = parseInt(match[1], 10)
      // If it's hours, convert to minutes
      if (pattern.source.includes('hr|hora')) {
        return value * 60
      }
      return value
    }
  }
  
  return 0 // Default if no duration found
}

// Sale/services response type
interface SaleServicesResponse {
  Services: Array<{
    Id: string
    Name: string
    Price: number
    OnlinePrice: number
    TaxIncluded: number
    TaxRate: number
    ProductId: number
    ProgramId: number
    Program: string
    RevenueCategory: string
    SellOnline: boolean
    Count: number // Number of visits - 1 = single session
    ExpirationLength: number
    ExpirationUnit: string
  }>
}

// Session types response (for appointments)
interface SessionTypesResponse {
  SessionTypes: Array<{
    Id: number // This is the SessionTypeId used for appointments
    Name: string
    Description: string | null
    DefaultTimeLength: number // Duration in minutes
    ProgramId: number
    Category: string
    OnlineDescription: string | null
    NumDeducted: number // Number of visits deducted
    SiteId: number
  }>
}

// Get session types from /site/sessiontypes - these are used for appointments
// The Id returned here is the SessionTypeId required by appointment APIs
export async function getSessionTypes(onlineOnly: boolean = true) {
  const response = await mindbodyRequest<SessionTypesResponse>('/site/sessiontypes', {
    params: {
      limit: 200,
      onlineOnly: onlineOnly,
    }
  })

  const sessionTypes = response.SessionTypes || []
  console.log(`Session types from Mindbody (onlineOnly=${onlineOnly}):`, sessionTypes.length)

  return sessionTypes
}

export interface MindbodyResource {
  Id: number
  Name: string
  Color?: string | null
  Description?: string | null
  Programs?: Array<{ Id: number; Name?: string; ScheduleType?: string }>
}

export interface MindbodyResourceAvailability {
  ResourceId: number
  ResourceName?: string
  StartDateTime?: string
  EndDateTime?: string
  Programs?: Array<{ Id: number; Name?: string; ScheduleType?: string }>
  ProgramId?: number
  LocationId?: number
  // Some Mindbody responses also include these for context:
  Staff?: { Id: number; FirstName?: string; LastName?: string }
  SessionType?: { Id: number; Name?: string }
}

export async function getResourceAvailabilities(params: {
  startDate: string
  endDate?: string
  programIds?: number[]
  locationIds?: number[]
  resourceIds?: number[]
  scheduleTypes?: Array<'Appointment' | 'Resource' | 'Media'>
  limit?: number
  offset?: number
}) {
  interface Response {
    PaginationResponse?: {
      RequestedLimit: number
      RequestedOffset: number
      PageSize: number
      TotalResults: number
    }
    ResourceAvailabilities?: MindbodyResourceAvailability[]
  }

  const queryParams: Record<string, ParamValue> = {
    startDate: params.startDate,
    limit: params.limit ?? 200,
    offset: params.offset ?? 0,
  }
  if (params.endDate) queryParams.endDate = params.endDate
  if (params.programIds && params.programIds.length > 0) queryParams.programIds = params.programIds
  if (params.locationIds && params.locationIds.length > 0) queryParams.locationIds = params.locationIds
  if (params.resourceIds && params.resourceIds.length > 0) queryParams.resourceIds = params.resourceIds
  if (params.scheduleTypes && params.scheduleTypes.length > 0) queryParams.scheduleTypes = params.scheduleTypes

  const response = await mindbodyRequest<Response>('/site/resourceavailabilities', {
    params: queryParams,
  })

  const items = response.ResourceAvailabilities || []
  console.log(`ResourceAvailabilities from Mindbody:`, items.length, 'items')
  if (response.PaginationResponse) console.log('Pagination:', response.PaginationResponse)
  return items
}

export async function getResources(params: { includeInactive?: boolean; resourceIds?: number[] } = {}) {
  interface ResourcesResponse {
    Resources?: MindbodyResource[]
    PaginationResponse?: {
      TotalResults: number
      RequestedLimit: number
      RequestedOffset: number
    }
  }

  const queryParams: Record<string, ParamValue> = { limit: 200 }
  if (params.includeInactive) queryParams.includeInactive = true
  if (params.resourceIds && params.resourceIds.length > 0) queryParams.resourceIds = params.resourceIds

  const response = await mindbodyRequest<ResourcesResponse>('/site/resources', {
    params: queryParams,
  })

  const resources = response.Resources || []
  console.log(`Resources from Mindbody:`, resources.length)
  return resources
}

// Normalize name for matching between sale/services and sessiontypes
function normalizeServiceName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    // Remove common variations
    .replace(/\s+/g, ' ')  // Multiple spaces to single
    .replace(/[–—]/g, '-') // Different dash types
}

// Find matching session type - exact match only
function findSessionTypeMatch(
  name: string,
  sessionTypeMap: Map<string, { Id: number; Duration: number; ProgramId: number; Description?: string }>
): { Id: number; Duration: number; ProgramId: number; Description?: string } | undefined {
  const normalizedName = normalizeServiceName(name)

  // Exact match only
  if (sessionTypeMap.has(normalizedName)) {
    return sessionTypeMap.get(normalizedName)
  }

  return undefined
}

// Shared function to fetch all online bookable services from Mindbody
// Returns all services with session type matching applied
async function fetchAllOnlineBookableServices(locationId?: number) {
  // Fetch both session types and sale services in parallel
  const [sessionTypes, saleServicesResponse] = await Promise.all([
    getSessionTypes(true), // Only online bookable session types
    mindbodyRequest<SaleServicesResponse>('/sale/services', {
      params: {
        limit: 200,
        sellOnline: true,
        ...(locationId ? { locationId: locationId } : {})
      }
    })
  ])

  const allSaleServices = saleServicesResponse.Services || []
  console.log('Total sale/services from Mindbody:', allSaleServices.length)
  console.log('Total online session types:', sessionTypes.length)

  // Create a map of session types by normalized name for matching
  const sessionTypeMap = new Map<string, { Id: number; Duration: number; ProgramId: number; Description: string }>()
  for (const st of sessionTypes) {
    const normalizedName = normalizeServiceName(st.Name)
    sessionTypeMap.set(normalizedName, {
      Id: st.Id,
      Duration: st.DefaultTimeLength || 0,
      ProgramId: st.ProgramId,
      Description: st.OnlineDescription || st.Description || '',
    })
  }

  // Filter all sale services (online bookable, single session, has price)
  const filteredServices = allSaleServices.filter(s =>
    s.SellOnline === true &&
    s.Count === 1 &&
    s.Price > 0
  )
  console.log('Filtered sale services (SellOnline, single session, has price):', filteredServices.length)

  // Transform and match with session types for correct Id
  const services = filteredServices.map(s => {
    const sessionType = findSessionTypeMatch(s.Name, sessionTypeMap)

    // Use SessionTypeId from session types if found, otherwise use ProductId
    const serviceId = sessionType?.Id || s.ProductId
    const duration = sessionType?.Duration || parseDurationFromName(s.Name)

    if (!sessionType) {
      console.log(`Warning: No session type match for service: ${s.Name} (ProgramId=${s.ProgramId})`)
    }

    return {
      Id: serviceId, // SessionTypeId for appointments
      ProductId: s.ProductId,
      Name: s.Name,
      Description: sessionType?.Description || '',
      Duration: duration,
      Price: removeTaxFromPrice(s.Price || s.OnlinePrice || 0),
      OnlinePrice: removeTaxFromPrice(s.OnlinePrice),
      TaxIncluded: s.TaxIncluded,
      OnlineBooking: s.SellOnline,
      Category: getSpanishCategory(s.ProgramId),
      ProgramId: s.ProgramId,
      IsAddOn: false,
      HasSessionTypeMatch: sessionType !== undefined,
    }
  })

  return { services, sessionTypeMap }
}

// Get services (treatments) - excludes Adicionales (ProgramId 8)
// Filter: Online bookable, single session, has price, NOT Adicionales
export async function getServices(locationId?: number) {
  const { services, sessionTypeMap } = await fetchAllOnlineBookableServices(locationId)

  // Filter out Adicionales (ProgramId 8) and only include services with session type match
  const onlineBookableServices = services.filter(s =>
    s.ProgramId !== 8 && // Exclude Adicionales
    findSessionTypeMatch(s.Name, sessionTypeMap) !== undefined
  )

  console.log('Online bookable services (excluding Adicionales):', onlineBookableServices.length)
  console.log('Services with prices (tax removed):', onlineBookableServices.filter(s => s.Price > 0).length)

  return onlineBookableServices
}

// Get ALL online bookable services for promotions (including those without session type match)
// Used to display promotion services in the booking widget
// These services are online bookable in Mindbody but may not have exact session type name matches
export async function getOnlineBookableServicesForPromotions(locationId?: number) {
  const { services } = await fetchAllOnlineBookableServices(locationId)

  // Return ALL online bookable services including add-ons (Adicionales)
  // Promotions can include any service type
  console.log('All online bookable services for promotions (no filters):', services.length)

  return services
}

// Get add-ons (Adicionales) - only ProgramId 8
// Filter: Online bookable, single session, has price, ONLY Adicionales, with session type match
export async function getAddons(locationId?: number) {
  const { services, sessionTypeMap } = await fetchAllOnlineBookableServices(locationId)

  // Filter for Adicionales only (ProgramId 8) and require session type match for booking
  const onlineBookableAddons = services.filter(s =>
    s.ProgramId === 8 && // Only Adicionales
    findSessionTypeMatch(s.Name, sessionTypeMap) !== undefined
  )

  console.log('Online bookable addons (Adicionales only):', onlineBookableAddons.length)
  console.log('Addons with prices (tax removed):', onlineBookableAddons.filter(s => s.Price > 0).length)

  return onlineBookableAddons
}

// ===========================================
// GET ALL SERVICES (for admin menu management)
// Returns ALL services from Mindbody, including non-online-bookable ones
// Used by admin to manage which services appear on menu pages
// ===========================================
export async function getAllServices(locationId?: number) {
  // Fetch ALL session types, ONLINE-ONLY session types, and sale services in parallel
  const [allSessionTypes, onlineSessionTypes, saleServicesResponse] = await Promise.all([
    getSessionTypes(false), // Include ALL session types
    getSessionTypes(true),  // Only online bookable session types
    mindbodyRequest<SaleServicesResponse>('/sale/services', {
      params: {
        limit: 200,
        // Don't filter by sellOnline - get all services
        ...(locationId ? { locationId: locationId } : {})
      }
    })
  ])

  const allSaleServices = saleServicesResponse.Services || []
  console.log('Total sale/services from Mindbody (all):', allSaleServices.length)
  console.log('Total session types (all):', allSessionTypes.length)
  console.log('Total ONLINE session types:', onlineSessionTypes.length)

  // Create a set of online bookable session type IDs for quick lookup
  const onlineSessionTypeIds = new Set(onlineSessionTypes.map(st => st.Id))
  console.log('Online bookable session type IDs:', Array.from(onlineSessionTypeIds))

  // Create a map of session types by normalized name for matching
  const sessionTypeMap = new Map<string, { Id: number; Duration: number; ProgramId: number; Description: string }>()
  for (const st of allSessionTypes) {
    const normalizedName = normalizeServiceName(st.Name)
    sessionTypeMap.set(normalizedName, {
      Id: st.Id,
      Duration: st.DefaultTimeLength || 0,
      ProgramId: st.ProgramId,
      Description: st.OnlineDescription || st.Description || '',
    })
  }

  // Filter for single session services with price (but don't require SellOnline)
  // "Eliminado -" is the house convention for retired pricing options that
  // Mindbody won't let us delete — keep them out of the admin entirely.
  const filteredServices = allSaleServices.filter(s =>
    s.Count === 1 && // Single session only
    s.Price > 0 && // Has price
    !/^eliminado\b/i.test(s.Name.trim())
  )
  console.log('Filtered sale services (single session, has price):', filteredServices.length)

  // Transform services - include both online and offline bookable
  const services = filteredServices.map(s => {
    const sessionType = findSessionTypeMatch(s.Name, sessionTypeMap)

    // Use SessionTypeId from session types if found, otherwise use ProductId
    const serviceId = sessionType?.Id || s.ProductId
    const duration = sessionType?.Duration || parseDurationFromName(s.Name)

    // Determine online bookability from session type, NOT from sale/services SellOnline
    // A service is online bookable only if its session type ID is in the online session types list
    const isOnlineBookable = sessionType ? onlineSessionTypeIds.has(sessionType.Id) : false

    return {
      Id: serviceId,
      ProductId: s.ProductId,
      Name: s.Name,
      Description: sessionType?.Description || '',
      Duration: duration,
      Price: removeTaxFromPrice(s.Price || s.OnlinePrice || 0),
      OnlinePrice: removeTaxFromPrice(s.OnlinePrice),
      TaxIncluded: s.TaxIncluded,
      OnlineBooking: isOnlineBookable, // True only if session type is in online bookable list
      Category: getSpanishCategory(s.ProgramId),
      ProgramId: s.ProgramId,
      IsAddOn: s.ProgramId === 8,
      HasSessionTypeMatch: sessionType !== undefined,
    }
  })

  // Dedupe: when several retail products share one session type (e.g. an old
  // pricing option left behind after a treatment moved category), keep the one
  // whose program matches the session type's CURRENT program — that's the
  // category source of truth for appointments.
  const byId = new Map<number, (typeof services)[number]>()
  for (const svc of services) {
    const existing = byId.get(svc.Id)
    if (!existing) {
      byId.set(svc.Id, svc)
      continue
    }
    const sessionType = findSessionTypeMatch(svc.Name, sessionTypeMap)
    const trueProgramId = sessionType?.ProgramId
    if (trueProgramId && svc.ProgramId === trueProgramId && existing.ProgramId !== trueProgramId) {
      byId.set(svc.Id, svc)
    }
  }
  const dedupedServices = Array.from(byId.values())
  if (dedupedServices.length !== services.length) {
    console.log(`Deduped ${services.length - dedupedServices.length} stale retail duplicates`)
  }

  console.log('All services for admin:', dedupedServices.length)
  console.log('Online bookable services:', dedupedServices.filter(s => s.OnlineBooking).length)
  console.log('Offline only services:', dedupedServices.filter(s => !s.OnlineBooking).length)

  return dedupedServices
}

// Get staff - basic endpoint without service filtering
export async function getStaff(locationId?: number) {
  interface StaffResponse {
    StaffMembers: Array<{
      Id: number
      FirstName: string
      LastName: string
      DisplayName: string
      Bio: string | null
      ImageUrl: string | null
      AppointmentTrn?: boolean
      Email?: string
      MobilePhone?: string
      isMale?: boolean
    }>
  }

  console.log('getStaff called with locationId:', locationId)

  const response = await mindbodyRequest<StaffResponse>('/staff/staff', {
    params: locationId ? { locationIds: locationId } : undefined
  })

  const allStaff = response.StaffMembers || []
  console.log('Total staff from Mindbody:', allStaff.length)

  // Filter for appointment providers - AppointmentTrn may be undefined, so default to true
  // Include staff if AppointmentTrn is true OR undefined (not explicitly false)
  const filteredStaff = allStaff
    .filter(s => s.AppointmentTrn !== false)
    .map(s => ({
      Id: s.Id,
      FirstName: s.FirstName,
      LastName: s.LastName,
      DisplayName: s.DisplayName || `${s.FirstName} ${s.LastName}`,
      Bio: s.Bio,
      ImageUrl: s.ImageUrl,
      AppointmentTrn: s.AppointmentTrn ?? true,
    }))

  console.log('Filtered staff (appointment providers):', filteredStaff.length)

  return filteredStaff
}

/**
 * Appointment staff at one spa who can do one treatment (Mindbody filters
 * `/staff/staff` by `sessionTypeId`; checked against the live API Dec 9 2026).
 */
export async function getStaffForSessionType(
  locationId: number,
  sessionTypeId: number
): Promise<PanelStaff[]> {
  interface StaffResponse {
    StaffMembers?: Array<{
      Id: number
      FirstName: string
      LastName: string
      DisplayName?: string | null
      ImageUrl?: string | null
      AppointmentTrn?: boolean
    }>
  }

  const response = await mindbodyRequest<StaffResponse>('/staff/staff', {
    params: { locationIds: locationId, sessionTypeId },
  })

  return (response.StaffMembers || [])
    .filter(s => s.AppointmentTrn !== false)
    .map(s => ({
      id: s.Id,
      name: s.DisplayName || `${s.FirstName} ${s.LastName}`.trim(),
      imageUrl: s.ImageUrl ?? null,
    }))
}

// Get available staff for specific services by checking bookable items
// This returns staff who have availability for the given services in the next 14 days
export async function getAvailableStaffForServices(params: {
  locationId: number
  sessionTypeIds: number[]
}): Promise<Array<{
  Id: number
  FirstName: string
  LastName: string
  DisplayName: string
  Bio: string | null
  ImageUrl: string | null
  AppointmentTrn: boolean
}>> {
  // Get availability for the next 14 days to find staff who can perform these services
  const today = new Date()
  const twoWeeksLater = new Date(today)
  twoWeeksLater.setDate(today.getDate() + 14)

  const startDate = today.toISOString().split('T')[0]
  const endDate = twoWeeksLater.toISOString().split('T')[0]

  try {
    const bookableItems = await getBookableItems({
      locationIds: params.locationId,
      sessionTypeIds: params.sessionTypeIds,
      startDate,
      endDate,
    })

    // Extract unique staff from bookable items
    const staffMap = new Map<number, {
      Id: number
      FirstName: string
      LastName: string
      DisplayName: string
      Bio: string | null
      ImageUrl: string | null
      AppointmentTrn: boolean
    }>()

    for (const item of bookableItems) {
      if (item.Staff && !staffMap.has(item.Staff.Id)) {
        staffMap.set(item.Staff.Id, {
          Id: item.Staff.Id,
          FirstName: item.Staff.FirstName,
          LastName: item.Staff.LastName,
          DisplayName: `${item.Staff.FirstName} ${item.Staff.LastName}`,
          Bio: null,
          ImageUrl: null,
          AppointmentTrn: true,
        })
      }
    }

    return Array.from(staffMap.values())
  } catch (error) {
    console.error('Error getting available staff for services:', error)
    // Fall back to regular staff list
    return getStaff(params.locationId)
  }
}

// Get available dates - returns dates when staff are scheduled to work
// Use this first to narrow down which dates to check for bookable items
// Note: Mindbody API v6 expects sessionTypeIds as an array (repeated params)
export async function getAvailableDates(params: {
  locationId: number
  sessionTypeIds: number[]
  staffId?: number
  startDate: string
  endDate: string
}) {
  interface AvailableDatesResponse {
    AvailableDates: string[] // Array of date strings like "2026-01-15"
  }

  console.log('getAvailableDates called with:', params)

  const queryParams: Record<string, ParamValue> = {
    locationId: params.locationId,
    sessionTypeIds: params.sessionTypeIds, // Pass as array (repeated params)
    startDate: params.startDate,
    endDate: params.endDate,
  }

  if (params.staffId) {
    queryParams.staffId = params.staffId
  }

  const response = await mindbodyRequest<AvailableDatesResponse>('/appointment/availabledates', {
    params: queryParams
  })

  console.log('Available dates response:', response.AvailableDates?.length || 0, 'dates')

  return response.AvailableDates || []
}

// Get staff with availability - uses availabledates endpoint to find staff who have dates
export async function getStaffWithAvailability(params: {
  locationId: number
  sessionTypeIds: number[]
  startDate: string
  endDate: string
}): Promise<Array<{
  Id: number
  FirstName: string
  LastName: string
  DisplayName: string
  Bio: string | null
  ImageUrl: string | null
  AppointmentTrn: boolean
}>> {
  console.log('getStaffWithAvailability called with:', params)

  // First get all staff for this location
  const allStaff = await getStaff(params.locationId)
  console.log('All staff for location:', allStaff.length)

  if (allStaff.length === 0) {
    return []
  }

  // Check each staff member for available dates
  const staffWithAvailability: typeof allStaff = []

  for (const staff of allStaff) {
    try {
      const availableDates = await getAvailableDates({
        locationId: params.locationId,
        sessionTypeIds: params.sessionTypeIds,
        staffId: staff.Id,
        startDate: params.startDate,
        endDate: params.endDate,
      })

      if (availableDates.length > 0) {
        staffWithAvailability.push(staff)
        console.log(`Staff ${staff.DisplayName} has ${availableDates.length} available dates`)
      }
    } catch (error) {
      console.error(`Error checking availability for staff ${staff.Id}:`, error)
      // Include staff anyway if we can't check - better to show than hide
      staffWithAvailability.push(staff)
    }
  }

  console.log('Staff with availability:', staffWithAvailability.length)

  return staffWithAvailability
}

// Get bookable items (availability) - returns specific time slots
// Note: Mindbody API v6 /appointment/bookableitems requires:
// - locationIds (array) - required
// - sessionTypeIds (array) - optional, filters by session type
// - staffIds (array) - optional, filters by staff
// - startDate, endDate - date range
// - limit - max results (default 100)
export interface BookableItem {
  Id: number
  StartDateTime: string
  EndDateTime: string
  Staff: {
    Id: number
    FirstName: string
    LastName: string
  }
  Location: {
    Id: number
    Name: string
  }
  SessionType: {
    Id: number
    Name: string
  }
  Resources?: Array<{
    Id: number
    Name?: string
  }>
}

export async function getBookableItems(params: {
  locationIds: number
  sessionTypeIds?: number[]
  staffIds?: number
  startDate: string
  endDate: string
  includeResourceAvailability?: boolean
}) {
  interface BookableItemsResponse {
    AvailableItems: BookableItem[]
    PaginationResponse?: {
      TotalResults: number
      RequestedLimit: number
      RequestedOffset: number
    }
  }

  console.log('getBookableItems called with:', params)

  // Build params - Mindbody API expects arrays for locationIds and sessionTypeIds
  const queryParams: Record<string, ParamValue> = {
    // Pass locationIds as array (repeated params)
    locationIds: [params.locationIds],
    startDate: params.startDate,
    endDate: params.endDate,
    limit: 200, // Increase limit to get more results
  }

  // Only add sessionTypeIds if provided and not empty
  if (params.sessionTypeIds && params.sessionTypeIds.length > 0) {
    queryParams.sessionTypeIds = params.sessionTypeIds
  }

  if (params.staffIds) {
    queryParams.staffIds = [params.staffIds]
  }

  if (params.includeResourceAvailability) {
    queryParams.includeResourceAvailability = true
  }

  console.log('getBookableItems query params:', queryParams)

  // Mindbody GET /appointment/bookableitems uses query params
  const response = await mindbodyRequest<BookableItemsResponse>('/appointment/bookableitems', {
    params: queryParams
  })

  console.log('Bookable items response:', response.AvailableItems?.length || 0, 'items')
  if (response.PaginationResponse) {
    console.log('Pagination:', response.PaginationResponse)
  }

  return response.AvailableItems || []
}

// Get staff appointment availability - returns available time blocks for staff
// This endpoint shows when staff are available for appointments
export async function getStaffAppointmentAvailability(params: {
  locationId: number
  staffIds?: number[]
  startDateTime: string  // ISO datetime
  endDateTime: string    // ISO datetime
}) {
  interface StaffAvailabilityResponse {
    StaffMembers: Array<{
      Id: number
      FirstName: string
      LastName: string
      Availabilities: Array<{
        StartDateTime: string
        EndDateTime: string
        BookableEndDateTime: string
      }>
    }>
  }

  console.log('getStaffAppointmentAvailability called with:', params)

  const queryParams: Record<string, ParamValue> = {
    locationId: params.locationId,
    startDateTime: params.startDateTime,
    endDateTime: params.endDateTime,
  }

  if (params.staffIds && params.staffIds.length > 0) {
    queryParams.staffIds = params.staffIds
  }

  const response = await mindbodyRequest<StaffAvailabilityResponse>('/staff/staffappointmentavailability', {
    params: queryParams
  })

  console.log('Staff availability response:', response.StaffMembers?.length || 0, 'staff members')

  return response.StaffMembers || []
}

// Get appointments for staff - shows existing bookings to determine availability
export async function getStaffAppointments(params: {
  locationId: number
  staffIds?: number[]
  startDate: string
  endDate: string
  limit?: number
  offset?: number
}) {
  interface StaffAppointmentsResponse {
    Appointments: Array<{
      Id: number
      StartDateTime: string
      EndDateTime: string
      Status: string
      Staff: {
        Id: number
        FirstName: string
        LastName: string
      }
      Location: {
        Id: number
        Name: string
      }
      SessionType: {
        Id: number
        Name: string
      }
      Client?: {
        Id: number
        FirstName: string
        LastName: string
      }
    }>
    PaginationResponse?: {
      TotalResults: number
      RequestedLimit: number
      RequestedOffset: number
    }
  }

  console.log('getStaffAppointments called with:', params)

  const queryParams: Record<string, ParamValue> = {
    locationIds: [params.locationId],
    startDate: params.startDate,
    endDate: params.endDate,
    limit: params.limit ?? 200,
    offset: params.offset ?? 0,
  }

  if (params.staffIds && params.staffIds.length > 0) {
    queryParams.staffIds = params.staffIds
  }

  const response = await mindbodyRequest<StaffAppointmentsResponse>('/appointment/staffappointments', {
    params: queryParams
  })

  console.log('Staff appointments response:', response.Appointments?.length || 0, 'appointments')

  return {
    appointments: response.Appointments || [],
    pagination: response.PaginationResponse,
  }
}

// Paginated version — fetches all staff appointments across pages
export async function getAllStaffAppointments(params: {
  locationId: number
  staffIds?: number[]
  startDate: string
  endDate: string
}) {
  const PAGE_SIZE = 200
  const all: Awaited<ReturnType<typeof getStaffAppointments>>['appointments'] = []
  let offset = 0

  while (true) {
    const { appointments, pagination } = await getStaffAppointments({
      ...params,
      limit: PAGE_SIZE,
      offset,
    })
    all.push(...appointments)

    const total = pagination?.TotalResults ?? appointments.length
    offset += PAGE_SIZE
    if (offset >= total || appointments.length < PAGE_SIZE) break
  }

  return all
}

// Get active session types that have availability
// This endpoint returns session types with staff assignments
export async function getActiveSessionTypes(params: {
  locationId: number
  startDate: string
  endDate: string
}) {
  interface ActiveSessionTypesResponse {
    SessionTypes: Array<{
      Id: number
      Name: string
      ProgramId: number
      DefaultTimeLength: number
      OnlineDescription: string | null
    }>
  }

  console.log('getActiveSessionTypes called with:', params)

  const response = await mindbodyRequest<ActiveSessionTypesResponse>('/appointment/activesessiontypes', {
    params: {
      scheduleType: 'Appointment',
      locationId: params.locationId,
      startDate: params.startDate,
      endDate: params.endDate,
    }
  })

  console.log('Active session types response:', response.SessionTypes?.length || 0, 'session types')

  return response.SessionTypes || []
}

// Get schedule items - returns raw schedule blocks for staff
export interface ScheduleItemAppointment {
  Id: number
  StartDateTime: string
  EndDateTime: string
  Status: string
  Duration?: number
  ProgramId?: number
  SessionTypeId?: number
  StaffId?: number
  LocationId?: number
  ClientId?: string
  SessionType?: {
    Id: number
    Name: string
  }
  // Resources Mindbody returns on the appointment. Empty array on legacy
  // appointments booked before our flow started attaching ResourceIds.
  Resources?: Array<{
    Id: number
    Name?: string
  }>
}

export async function getScheduleItems(params: {
  locationIds: number[]
  staffIds?: number[]
  startDate: string
  endDate: string
}) {
  interface ScheduleItemsResponse {
    StaffMembers: Array<{
      Id: number
      FirstName: string
      LastName: string
      Appointments: ScheduleItemAppointment[]
      Availabilities: Array<{
        Id: number
        StartDateTime: string
        EndDateTime: string
        BookableEndDateTime?: string
      }>
      Unavailabilities: Array<{
        Id: number
        StartDateTime: string
        EndDateTime: string
        // Reason label set in Mindbody (e.g. "ALMUERZO"); not always present.
        Description?: string | null
      }>
    }>
  }

  console.log('getScheduleItems called with:', params)

  const queryParams: Record<string, ParamValue> = {
    locationIds: params.locationIds,
    startDate: params.startDate,
    endDate: params.endDate,
  }

  if (params.staffIds && params.staffIds.length > 0) {
    queryParams.staffIds = params.staffIds
  }

  const response = await mindbodyRequest<ScheduleItemsResponse>('/appointment/scheduleitems', {
    params: queryParams
  })

  console.log('Schedule items response:', response.StaffMembers?.length || 0, 'staff members')

  return response.StaffMembers || []
}

// Add appointment
export async function addAppointment(appointmentData: {
  ClientId: string | number  // Mindbody accepts the string Id or numeric UniqueId; both map to Custom ID lookup
  LocationId: number
  StaffId?: number
  SessionTypeId: number
  StartDateTime: string
  EndDateTime?: string
  Notes?: string
  StaffRequested?: boolean
}) {
  interface AppointmentResponse {
    Appointment: {
      Id: number
      ClientId: number | string
      LocationId: number
      StaffId: number
      StartDateTime: string
      EndDateTime: string
      Status: string
      Staff?: {
        Id: number
        FirstName: string
        LastName: string
        DisplayName?: string
      }
      Client?: {
        Id: string | number
        FirstName: string
        LastName: string
        Email?: string
        MobilePhone?: string
      }
    }
    Error?: {
      Message: string
      Code: string
    }
  }

  // The note is the customer's own words (and a gift card code): the log
  // keeps the ids and the times of the request, and of the answer below.
  console.log('=== addAppointment called ===')
  console.log('Request data:', JSON.stringify(mindbodyBodyForLog(appointmentData)))

  // Mindbody API expects specific field names - ensure proper casing
  // The API is case-sensitive and expects these exact field names
  const requestBody = {
    ClientId: appointmentData.ClientId, // string Id from Mindbody client record (Custom ID lookup)
    LocationId: appointmentData.LocationId,
    StaffId: appointmentData.StaffId,
    SessionTypeId: appointmentData.SessionTypeId,
    StartDateTime: appointmentData.StartDateTime,
    EndDateTime: appointmentData.EndDateTime,
    Notes: appointmentData.Notes,
    StaffRequested: appointmentData.StaffRequested ?? false,
  }

  console.log('Final request body:', JSON.stringify(mindbodyBodyForLog(requestBody)))

  const response = await mindbodyRequest<AppointmentResponse>('/appointment/addappointment', {
    method: 'POST',
    body: requestBody
  })

  // Check for error in response
  if (response.Error) {
    console.error('Mindbody API returned error:', response.Error)
    throw new Error(`Mindbody API error: ${response.Error.Message || response.Error.Code || 'Unknown error'}`)
  }

  // Validate that we got an appointment back
  if (!response.Appointment || !response.Appointment.Id) {
    console.error(`Mindbody API did not return a valid appointment: fields ${fieldNamesForLog(response)}`)
    throw new Error('Mindbody API did not return a valid appointment')
  }

  // The answer carries the client's record and the note: the log keeps what
  // names the appointment.
  const { Id, ClientId, LocationId, StaffId, StartDateTime, EndDateTime, Status } = response.Appointment
  console.log(
    'Mindbody addAppointment response:',
    JSON.stringify({ Id, ClientId, LocationId, StaffId, StartDateTime, EndDateTime, Status })
  )

  console.log('Successfully created appointment:', response.Appointment.Id)

  return response.Appointment
}

// Confirm an appointment in Mindbody
export async function confirmAppointment(appointmentId: number): Promise<boolean> {
  try {
    console.log(`Confirming appointment ${appointmentId}...`)
    await mindbodyRequest('/appointment/updateappointment', {
      method: 'POST',
      body: {
        AppointmentId: appointmentId,
        Execute: 'Confirm',
      }
    })
    console.log(`Successfully confirmed appointment ${appointmentId}`)
    return true
  } catch (error) {
    console.error(`Failed to confirm appointment ${appointmentId}:`, error)
    return false
  }
}

export async function removeAppointment(appointmentId: number): Promise<boolean> {
  try {
    console.log(`Cancelling appointment ${appointmentId}...`)
    await mindbodyRequest('/appointment/updateappointment', {
      method: 'POST',
      body: {
        AppointmentId: appointmentId,
        Execute: 'Cancel',
      }
    })
    console.log(`Successfully cancelled appointment ${appointmentId}`)
    return true
  } catch (error) {
    console.error(`Failed to cancel appointment ${appointmentId}:`, error)
    return false
  }
}

// Add multiple appointments (for multi-service bookings)
// All-or-nothing: if any appointment fails, previously created ones are cancelled
export async function addMultipleAppointments(appointments: Array<{
  ClientId: string | number  // string Id from Mindbody client record
  LocationId: number
  StaffId?: number
  SessionTypeId: number
  StartDateTime: string
  Notes?: string
  StaffRequested?: boolean
}>) {
  const createdAppointments: Array<{ id: number; appointment: ReturnType<typeof addAppointment> extends Promise<infer T> ? T : never }> = []

  for (let i = 0; i < appointments.length; i++) {
    const appointment = appointments[i]
    try {
      console.log(`=== Creating appointment ${i + 1}/${appointments.length} ===`)
      console.log('SessionTypeId:', appointment.SessionTypeId)
      console.log('StartDateTime:', appointment.StartDateTime)
      const result = await addAppointment(appointment)
      createdAppointments.push({ id: result.Id, appointment: result })

      // Use Mindbody's actual EndDateTime for the next appointment's start time.
      // This prevents overlap when Mindbody's stored duration differs from the
      // frontend value (e.g. service shows 35 min but Mindbody books it as 40 min).
      // Mindbody returns EndDateTime without a timezone offset and expects StartDateTime
      // in the same local-time format — pass it through as-is, no UTC conversion.
      if (i + 1 < appointments.length && result.EndDateTime) {
        console.log(`Mindbody EndDateTime for appt ${i + 1}: ${result.EndDateTime} → using as next start`)
        appointments[i + 1] = { ...appointments[i + 1], StartDateTime: result.EndDateTime }
      }
    } catch (error) {
      console.error(`=== Appointment ${i + 1} FAILED ===`)
      console.error('SessionTypeId:', appointment.SessionTypeId)
      console.error('Error:', error)

      // Roll back all previously created appointments
      if (createdAppointments.length > 0) {
        console.log(`Rolling back ${createdAppointments.length} previously created appointment(s)...`)
        for (const created of createdAppointments) {
          await removeAppointment(created.id)
        }
      }

      // Return failure with the error from the appointment that failed
      return {
        success: false as const,
        error: String(error),
        failedIndex: i,
        sessionTypeId: appointment.SessionTypeId,
      }
    }
  }

  return {
    success: true as const,
    appointments: createdAppointments.map(c => c.appointment),
  }
}


// CLIENT HISTORY & PORTAL FUNCTIONS
// ============================================

// Types for client history responses
export interface ClientVisit {
  AppointmentId: number
  AppointmentStatus: string
  ClassId: number | null
  ClientId: string
  StartDateTime: string
  EndDateTime: string
  LastModifiedDateTime: string
  LateCancelled: boolean
  LocationId: number
  MakeUp: boolean
  Name: string
  ServiceId: number
  SignedIn: boolean
  StaffId: number
  StaffName?: string
  WebSignup: boolean
  Action?: string
  Site?: {
    Id: number
    Name: string
  }
  Location?: {
    Id: number
    Name: string
  }
  Staff?: {
    Id: number
    FirstName: string
    LastName: string
    DisplayName?: string
  }
}

export interface ClientPurchase {
  Sale: {
    Id: number
    SaleDate: string
    SaleTime: string
    SaleDateTime: string
    OriginalSaleDateTime: string
    ClientId: string
    PurchasedItems: Array<{
      Id: number
      IsService: boolean
      BarcodeId: string | null
    }>
    LocationId: number
    Payments: Array<{
      Id: number
      Amount: number
      Method: number
      Type: string
      Notes: string | null
    }>
  }
  Description: string
  Quantity: number
  Price: number
  Discount: number
  Tax: number
  Returned: boolean
  PaymentRefId: number
  Id: number
  Status: string
  IsService: boolean
}

export interface ClientScheduledVisit {
  AppointmentId: number
  AppointmentStatus: string
  ClassId: number | null
  ClientId: string
  StartDateTime: string
  EndDateTime: string
  Id: number
  LastModifiedDateTime: string
  LateCancelled: boolean
  LocationId: number
  MakeUp: boolean
  Name: string
  ServiceId: number
  SignedIn: boolean
  StaffId: number
  WebSignup: boolean
  Staff?: {
    Id: number
    FirstName: string
    LastName: string
    DisplayName?: string
  }
  Location?: {
    Id: number
    Name: string
  }
}

// Get client visit history (past appointments)
export async function getClientVisits(params: {
  clientId: string
  startDate?: string
  endDate?: string
  limit?: number
  offset?: number
}) {
  interface ClientVisitsResponse {
    PaginationResponse: {
      RequestedLimit: number
      RequestedOffset: number
      PageSize: number
      TotalResults: number
    }
    Visits: ClientVisit[]
  }

  const queryParams = new URLSearchParams()
  queryParams.set('request.clientId', params.clientId)

  if (params.startDate) {
    queryParams.set('request.startDate', params.startDate)
  }
  if (params.endDate) {
    queryParams.set('request.endDate', params.endDate)
  }
  if (params.limit) {
    queryParams.set('request.limit', params.limit.toString())
  }
  if (params.offset) {
    queryParams.set('request.offset', params.offset.toString())
  }

  const response = await mindbodyRequest<ClientVisitsResponse>(
    `/client/clientvisits?${queryParams.toString()}`
  )

  return {
    visits: response.Visits || [],
    pagination: response.PaginationResponse
  }
}

// Get client purchase history
export async function getClientPurchases(params: {
  clientId: string
  startDate?: string
  endDate?: string
  limit?: number
  offset?: number
}) {
  interface ClientPurchasesResponse {
    PaginationResponse: {
      RequestedLimit: number
      RequestedOffset: number
      PageSize: number
      TotalResults: number
    }
    Purchases: ClientPurchase[]
  }

  const queryParams = new URLSearchParams()
  queryParams.set('request.clientId', params.clientId)

  if (params.startDate) {
    queryParams.set('request.startDate', params.startDate)
  }
  if (params.endDate) {
    queryParams.set('request.endDate', params.endDate)
  }
  if (params.limit) {
    queryParams.set('request.limit', params.limit.toString())
  }
  if (params.offset) {
    queryParams.set('request.offset', params.offset.toString())
  }

  const response = await mindbodyRequest<ClientPurchasesResponse>(
    `/client/clientpurchases?${queryParams.toString()}`
  )

  return {
    purchases: response.Purchases || [],
    pagination: response.PaginationResponse
  }
}

// Get client scheduled visits (upcoming appointments)
export async function getClientSchedule(params: {
  clientId: string
  startDate?: string
  endDate?: string
  limit?: number
  offset?: number
}) {
  interface ClientScheduleResponse {
    PaginationResponse: {
      RequestedLimit: number
      RequestedOffset: number
      PageSize: number
      TotalResults: number
    }
    Visits: ClientScheduledVisit[]
  }

  const queryParams = new URLSearchParams()
  queryParams.set('request.clientId', params.clientId)

  if (params.startDate) {
    queryParams.set('request.startDate', params.startDate)
  }
  if (params.endDate) {
    queryParams.set('request.endDate', params.endDate)
  }
  if (params.limit) {
    queryParams.set('request.limit', params.limit.toString())
  }
  if (params.offset) {
    queryParams.set('request.offset', params.offset.toString())
  }

  const response = await mindbodyRequest<ClientScheduleResponse>(
    `/client/clientschedule?${queryParams.toString()}`
  )

  return {
    visits: response.Visits || [],
    pagination: response.PaginationResponse
  }
}

// Get full client info with all details
export async function getClientCompleteInfo(clientId: string) {
  interface ClientInfoResponse {
    Client: {
      Id: string
      UniqueId: number
      FirstName: string
      LastName: string
      Email: string
      MobilePhone: string
      HomePhone: string
      BirthDate: string | null
      CreationDate: string
      Status: string
      Action: string
      PhotoUrl: string | null
      AddressLine1: string | null
      AddressLine2: string | null
      City: string | null
      State: string | null
      PostalCode: string | null
      Country: string | null
      IsProspect: boolean
      FirstAppointmentDate: string | null
      ReferredBy: string | null
      EmergencyContactInfoName: string | null
      EmergencyContactInfoPhone: string | null
      EmergencyContactInfoEmail: string | null
    }
  }

  // Use the mindbodyRequest helper with ClientIds parameter (Mindbody API v6 format)
  const response = await mindbodyRequest<ClientInfoResponse>('/client/clients', {
    params: {
      ClientIds: clientId
    }
  })

  // The API returns a Clients array, get the first one
  const clients = (response as unknown as { Clients: ClientInfoResponse['Client'][] }).Clients
  return clients?.[0] || null
}

// Custom client field interface
export interface CustomClientField {
  Id: number
  DataType: string
  Name: string
  Value?: string
}

// Get custom client fields configured for the site
export async function getCustomClientFields() {
  interface CustomFieldsResponse {
    CustomClientFields: Array<{
      Id: number
      DataType: string
      Name: string
    }>
  }

  const response = await mindbodyRequest<CustomFieldsResponse>(
    '/client/customclientfields'
  )

  return response.CustomClientFields || []
}

// Update client profile interface
export interface UpdateClientData {
  Id: string
  Active?: boolean   // Set to true to reactivate an inactive client
  FirstName?: string
  LastName?: string
  Email?: string
  MobilePhone?: string
  HomePhone?: string
  AddressLine1?: string
  AddressLine2?: string
  City?: string
  State?: string
  PostalCode?: string
  Country?: string
  BirthDate?: string
  EmergencyContactInfoName?: string
  EmergencyContactInfoPhone?: string
  EmergencyContactInfoEmail?: string
  /** The "send me promotional emails" box: the mailer only ever writes false (a "no" given to Mimosa). */
  SendPromotionalEmails?: boolean
  CustomClientFields?: Array<{
    Id: number
    Value: string
  }>
}

// Update client profile in Mindbody
export async function updateClient(clientData: UpdateClientData) {
  interface UpdateClientResponse {
    Client: {
      Id: string
      UniqueId: number
      FirstName: string
      LastName: string
      Email: string
      MobilePhone: string
      HomePhone: string
      BirthDate: string | null
      AddressLine1: string | null
      AddressLine2: string | null
      City: string | null
      State: string | null
      PostalCode: string | null
      Country: string | null
      CustomClientFields: Array<{
        Id: number
        DataType: string
        Name: string
        Value: string
      }>
    }
  }

  const response = await mindbodyRequest<UpdateClientResponse>('/client/updateclient', {
    method: 'POST',
    body: {
      Client: clientData,
      CrossRegionalUpdate: false  // Required for single-site updates
    }
  })

  return response.Client
}

// Get client with custom fields
export async function getClientWithCustomFields(clientId: string) {
  interface ClientWithFieldsResponse {
    Clients: Array<{
      Id: string
      UniqueId: number
      Active: boolean
      FirstName: string
      LastName: string
      Email: string
      MobilePhone: string
      HomePhone: string
      BirthDate: string | null
      AddressLine1: string | null
      AddressLine2: string | null
      City: string | null
      State: string | null
      PostalCode: string | null
      Country: string | null
      EmergencyContactInfoName: string | null
      EmergencyContactInfoPhone: string | null
      EmergencyContactInfoEmail: string | null
      CustomClientFields: Array<{
        Id: number
        DataType: string
        Name: string
        Value: string
      }>
    }>
  }

  console.log('getClientWithCustomFields - Fetching client ID:', clientId)

  // Use the mindbodyRequest helper with ClientIds parameter (Mindbody API v6 format)
  const response = await mindbodyRequest<ClientWithFieldsResponse>('/client/clients', {
    params: {
      ClientIds: clientId
    }
  })

  const client = response.Clients?.[0] || null

  if (!client) {
    console.warn('getClientWithCustomFields - No client found for ID:', clientId)
  }

  return client
}

// ===========================================
// PROMO CODES
// ===========================================

export interface MindbodyPromoCode {
  Id: number
  Code: string
  Name: string
  DiscountType: 'Percent' | 'Amount'
  DiscountAmount: number
  IsActive: boolean
  ActivationDate: string
  ExpirationDate: string
  MaxUses: number | null // null means unlimited
  TimesUsed: number
  AllowOnlineRedemption: boolean
  ApplicableItems: Array<{
    Id: number
    Name: string
    Type: string // 'Service', 'Product', etc.
  }>
}

interface PromoCodesResponse {
  PromoCodes: MindbodyPromoCode[]
  PaginationResponse?: {
    RequestedLimit: number
    RequestedOffset: number
    PageSize: number
    TotalResults: number
  }
}

// Get all promo codes from Mindbody
// Note: This endpoint requires staff user authorization
// Per API docs: GET /public/v6/site/promocodes (not /sale/promocodes)
export async function getPromoCodes(options?: {
  searchText?: string
  activeOnly?: boolean
}): Promise<MindbodyPromoCode[]> {
  const params: Record<string, ParamValue> = {
    'request.limit': 100,
    'request.offset': 0,
  }

  // Active only filter - defaults to true per API docs
  if (options?.activeOnly !== undefined) {
    params['request.activeOnly'] = options.activeOnly
  }

  // Note: The API doesn't have a native search parameter,
  // so we fetch all and filter client-side for partial text matching
  console.log('Fetching promo codes from Mindbody with params:', params)

  try {
    const response = await mindbodyRequest<PromoCodesResponse>('/site/promocodes', {
      params
    })

    let promoCodes = response.PromoCodes || []
    console.log('Received', promoCodes.length, 'promo codes from Mindbody')

    // If searchText provided, filter client-side by name, code, or applicable item names
    if (options?.searchText) {
      const searchLower = options.searchText.toLowerCase()
      promoCodes = promoCodes.filter(pc =>
        pc.Name?.toLowerCase().includes(searchLower) ||
        pc.Code?.toLowerCase().includes(searchLower) ||
        pc.ApplicableItems?.some(item => item.Name?.toLowerCase().includes(searchLower))
      )
      console.log('Filtered to', promoCodes.length, 'promo codes matching:', options.searchText)
    }

    return promoCodes
  } catch (error) {
    console.error('Error fetching promo codes:', error)
    throw error
  }
}

// Get a single promo code by code string
export async function getPromoCodeByCode(code: string): Promise<MindbodyPromoCode | null> {
  const promoCodes = await getPromoCodes({ searchText: code })

  // Find exact match
  const exactMatch = promoCodes.find(
    pc => pc.Code.toLowerCase() === code.toLowerCase()
  )

  return exactMatch || null
}

// ============================================================================
// Gift cards
// ============================================================================

export interface GiftCardBalance {
  BarcodeId: string
  RemainingBalance: number
}

/**
 * Look up a gift card's remaining balance by its printed barcode (our serial).
 * Returns null if Mindbody has no record of the card (i.e. the sale hasn't
 * been rung up yet, or the serial was mistyped).
 */
export async function getGiftCardBalance(
  barcodeId: string
): Promise<GiftCardBalance | null> {
  try {
    const response = await mindbodyRequest<GiftCardBalance>(
      '/sale/giftcardbalance',
      { params: { barcodeId } }
    )
    if (!response || typeof response.RemainingBalance !== 'number') {
      return null
    }
    return response
  } catch (error) {
    // Mindbody returns an error (4xx) when the barcode isn't found.
    // Surface as "not sold yet" rather than a generic failure.
    const msg = error instanceof Error ? error.message : String(error)
    if (/40[04]|not found|invalid/i.test(msg)) {
      return null
    }
    throw error
  }
}


export interface GiftCardProduct {
  Id: number
  ProductId?: number
  Name?: string
  /** The gift card's name as shown in Mindbody (the API calls it Description). */
  Description?: string
  CardValue?: number
  SalePrice?: number
  SoldOnline?: boolean
  Layouts?: Array<{ Id: number; Name?: string }>
}

/** GC products configured in Mindbody (feeds the shop catalog mapping). */
export async function getGiftCardProducts(): Promise<GiftCardProduct[]> {
  const response = await mindbodyRequest<{ GiftCards?: GiftCardProduct[] }>(
    '/sale/giftcards',
    { params: { soldOnline: false } }
  )
  return response?.GiftCards ?? []
}

export interface CustomPaymentMethod {
  Id: number
  Name: string
  Type?: string
}

/** Custom payment methods (to find the "Cortesía Web (Tilopay)" tender id). */
export async function getCustomPaymentMethods(): Promise<CustomPaymentMethod[]> {
  const response = await mindbodyRequest<{ PaymentMethods?: CustomPaymentMethod[] }>(
    '/sale/custompaymentmethods',
    {}
  )
  return response?.PaymentMethods ?? []
}

export interface PurchaseGiftCardInput {
  test?: boolean
  locationId: number
  giftCardId: number
  layoutId?: number
  purchaserClientId: string | number
  /**
   * Our own serial as the card number. Mindbody honours a supplied BarcodeId
   * (sandbox-verified), so the printed serial and the redemption code match.
   * Omit to let Mindbody mint one.
   */
  barcodeId?: string
  recipientName?: string
  recipientEmail?: string
  giftMessage?: string
  title?: string
  /** Tender: money was already collected by Tilopay, so this is a comp/custom tender. */
  paymentInfo: { Type: string; Metadata?: Record<string, unknown> }
}

export interface PurchaseGiftCardResult {
  BarcodeId?: string
  Value?: number
  AmountPaid?: number
  PurchaserClientId?: string | number
  RecipientEmail?: string
}

/**
 * Register an online gift-card sale in Mindbody so POS redemption and the
 * balance sync work exactly like admin-issued cards. Pass `barcodeId` to make
 * our serial the redemption code; Mindbody mints one only when it's omitted.
 * Either way, store the RETURNED BarcodeId — that's what redemption accepts.
 */
/**
 * Tax identity from the client's Mindbody custom fields (RUC = field 2,
 * DV = field 3). Business rule: a profile with only a RUC is a NATURAL person;
 * RUC **and** DV means a company (jurídico). Absent RUC => consumidor final.
 */
export interface ClientTaxIds {
  ruc: string | null
  dv: string | null
  isCompany: boolean
}

export async function getClientTaxIds(clientId: string | number): Promise<ClientTaxIds> {
  const empty: ClientTaxIds = { ruc: null, dv: null, isCompany: false }
  try {
    const response = await mindbodyRequest<{
      Clients?: Array<{ CustomClientFields?: Array<{ Id: number; Name?: string; Value?: string }> }>
    }>('/client/clients', { params: { ClientIds: String(clientId) } })

    const fields = response?.Clients?.[0]?.CustomClientFields ?? []
    const valueOf = (id: number, name: RegExp) =>
      fields.find(f => f.Id === id || (f.Name && name.test(f.Name)))?.Value?.trim() || null

    const ruc = valueOf(2, /^ruc$/i)
    const dv = valueOf(3, /^dv$/i)
    if (!ruc) return empty
    return { ruc, dv: dv || null, isCompany: !!dv }
  } catch (e) {
    // Never let a profile lookup block invoicing — fall back to consumidor final.
    console.error('getClientTaxIds failed:', e)
    return empty
  }
}

// ============================================================================
// Checkout (unified orders: settle appointments + retail with split tenders)
// ============================================================================

export interface PricingOptionMatch {
  pricingOptionId: number
  /** Raw Mindbody price in cents — TAX-INCLUSIVE, exactly what checkout charges. */
  priceCents: number
  name: string
}

/**
 * The pricing option that pays for a session type, with its RAW price
 * (unlike getServices(), which strips the included ITBMS for display).
 * Checkout must charge and post this exact amount or Mindbody rejects the
 * payment sum.
 */
export async function getPricingOptionForSessionType(
  sessionTypeId: number,
  locationId?: number
): Promise<PricingOptionMatch | null> {
  const response = await mindbodyRequest<{
    Services?: Array<{ Id: string | number; Name?: string; Price?: number; Count?: number }>
  }>('/sale/services', {
    params: {
      sessionTypeIds: sessionTypeId,
      limit: 50,
      ...(locationId ? { locationId } : {}),
    },
  })
  const options = (response?.Services ?? []).filter(
    s => typeof s.Price === 'number' && s.Price > 0
  )
  // Prefer single-session options (Count 1) — bundles/series also "pay for"
  // the session type but are not what an online order sells.
  const best = options.find(s => (s.Count ?? 1) === 1) ?? options[0]
  if (!best) return null
  return {
    pricingOptionId: Number(best.Id),
    priceCents: Math.round((best.Price as number) * 100),
    name: best.Name ?? '',
  }
}

export interface MindbodySaleSummary {
  Id: number
  SaleDateTime?: string
  LocationId?: number
  ClientId?: number | string
  Payments?: Array<{ Type?: string; Amount?: number }>
}

/**
 * Recent sales readback — the verify-on-timeout guard for checkoutshoppingcart
 * (which has no request deduplication). Before any posting retry, callers scan
 * today's sales for one matching the order's client + total.
 */
export async function getRecentSales(params: {
  startSaleDateTime: string // ISO date or datetime
  limit?: number
}): Promise<MindbodySaleSummary[]> {
  const response = await mindbodyRequest<{ Sales?: MindbodySaleSummary[] }>(
    '/sale/sales',
    { params: { startSaleDateTime: params.startSaleDateTime, limit: params.limit ?? 200 } }
  )
  return response?.Sales ?? []
}

export interface CheckoutCartItem {
  /** 'Service' = pricing option (appointments); 'Product' reserved for retail. */
  type: 'Service' | 'Product'
  /** Pricing option id from GET /sale/services (NOT the session type id). */
  metadataId: number
  quantity?: number
  /** Appointments this item settles (book-first-then-pay). */
  appointmentIds?: number[]
  /** Exact discount in dollars, computed by our promo engine — Mindbody never recomputes. */
  discountAmount?: number
  /** Carries the Tilopay tpt for reconciliation (Custom tenders have no notes field). */
  salesNotes?: string
}

export type CheckoutPayment =
  | { type: 'GiftCard'; cardNumber: string; amount: number }
  | { type: 'Custom'; customPaymentMethodId: number; amount: number }
  | { type: 'Cash'; amount: number }

export interface CheckoutCartInput {
  clientId: string | number
  locationId: number
  items: CheckoutCartItem[]
  payments: CheckoutPayment[]
  /** Test:true validates + returns server totals without committing anything. */
  test?: boolean
}

export interface CheckoutCartResult {
  SaleId?: number
  SubTotal?: number
  DiscountTotal?: number
  TaxTotal?: number
  GrandTotal?: number
}

/**
 * POST /sale/checkoutshoppingcart. Two-step contract (sandbox-verified):
 * call with test:true first and pay EXACTLY the returned GrandTotal — Mindbody
 * rejects any payment sum that doesn't match its own computed total.
 * InStore:true + explicit LocationId attributes the sale to the real location
 * (1/2), not the "98 Online Store" bucket (spike sale 100170604/-06).
 * WARNING: this endpoint has NO request deduplication — callers must be
 * single-flight per order and verify via GET /sale/sales before any retry.
 */
export async function checkoutShoppingCart(
  input: CheckoutCartInput
): Promise<CheckoutCartResult> {
  const response = await mindbodyRequest<{
    ShoppingCart?: CheckoutCartResult
    Appointments?: unknown[]
  }>('/sale/checkoutshoppingcart', {
    method: 'POST',
    body: {
      ClientId: String(input.clientId),
      Test: input.test ?? false,
      InStore: true,
      LocationId: input.locationId,
      SendEmail: false,
      Items: input.items.map(item => ({
        Item: { Type: item.type, Metadata: { Id: item.metadataId } },
        Quantity: item.quantity ?? 1,
        ...(item.appointmentIds?.length ? { AppointmentIds: item.appointmentIds } : {}),
        ...(item.discountAmount ? { DiscountAmount: item.discountAmount } : {}),
        ...(item.salesNotes ? { SalesNotes: item.salesNotes } : {}),
      })),
      Payments: input.payments.map(p => {
        if (p.type === 'GiftCard') {
          return { Type: 'GiftCard', Metadata: { CardNumber: p.cardNumber, Amount: p.amount } }
        }
        if (p.type === 'Custom') {
          return { Type: 'Custom', Metadata: { Id: p.customPaymentMethodId, Amount: p.amount } }
        }
        return { Type: 'Cash', Metadata: { Amount: p.amount } }
      }),
    },
  })
  const cart = response?.ShoppingCart
  if (!cart) throw new Error('checkoutshoppingcart: empty response')
  return cart
}

export async function purchaseGiftCard(
  input: PurchaseGiftCardInput
): Promise<PurchaseGiftCardResult> {
  return mindbodyRequest<PurchaseGiftCardResult>('/sale/purchasegiftcard', {
    method: 'POST',
    body: {
      Test: input.test ?? false,
      LocationId: input.locationId,
      GiftCardId: input.giftCardId,
      ...(input.layoutId ? { LayoutId: input.layoutId } : {}),
      PurchaserClientId: input.purchaserClientId,
      ...(input.barcodeId ? { BarcodeId: input.barcodeId } : {}),
      SendEmailReceipt: false,
      ...(input.recipientName ? { RecipientName: input.recipientName } : {}),
      ...(input.recipientEmail ? { RecipientEmail: input.recipientEmail } : {}),
      ...(input.giftMessage ? { GiftMessage: input.giftMessage } : {}),
      ...(input.title ? { Title: input.title } : {}),
      PaymentInfo: input.paymentInfo,
    },
  })
}
