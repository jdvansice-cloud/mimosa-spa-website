// ===========================================
// WHAT OF A MINDBODY REQUEST MAY BE LOGGED
// The server log is read by everyone who can open the project. It keeps what
// a diagnosis needs (ids, dates, paging, switches, amounts) and never a value
// that says who the customer is: a name, an email, a phone, a note, a tax id.
// ===========================================

/** Written in place of a value that is kept out of the log. */
export const NOT_LOGGED = '[not logged]'

// The fields whose VALUE is logged, in lower case and without the "request."
// some endpoints put in front. A field that is not named here is logged by its
// name alone, so a new field stays out of the log until it is added here.
const LOGGED_FIELDS = new Set([
  // Mindbody ids, and the gift card number (not a person's; other lines of the log name it too)
  'id', 'uniqueid', 'clientid', 'clientids', 'purchaserclientid',
  'locationid', 'locationids', 'staffid', 'staffids',
  'sessiontypeid', 'sessiontypeids', 'programid', 'programids', 'resourceids',
  'appointmentid', 'appointmentids', 'giftcardid', 'layoutid', 'barcodeid', 'cardnumber',
  // when
  'startdate', 'enddate', 'startdatetime', 'enddatetime',
  'startsaledatetime', 'endsaledatetime', 'lastmodifieddate',
  // paging
  'limit', 'offset',
  // switches, kinds and amounts
  'test', 'instore', 'sendemail', 'sendemailreceipt', 'staffrequested', 'crossregionalupdate',
  'active', 'activeonly', 'onlineonly', 'sellonline', 'soldonline',
  'includeinactive', 'includeresourceavailability',
  'execute', 'type', 'status', 'scheduletype', 'scheduletypes',
  'quantity', 'amount', 'discountamount',
])

const isLogged = (field: string): boolean => LOGGED_FIELDS.has(field.replace(/^request\./i, '').toLowerCase())

/**
 * The path of a request and its query, for the log: every parameter by name,
 * and the value only of those that carry no personal data.
 * "/client/clients?searchText=ana%40example.com&limit=5" is logged as
 * "/client/clients?searchText=[not logged]&limit=5".
 */
export function mindbodyPathForLog(pathAndQuery: string): string {
  const at = pathAndQuery.indexOf('?')
  if (at < 0) return pathAndQuery
  const query = [...new URLSearchParams(pathAndQuery.slice(at + 1))].map(
    ([name, value]) => `${name}=${isLogged(name) ? value : NOT_LOGGED}`
  )
  return query.length > 0 ? `${pathAndQuery.slice(0, at)}?${query.join('&')}` : pathAndQuery.slice(0, at)
}

/**
 * A request body (or any answer) for the log: the same shape and the same
 * field names, and the value only of the fields that carry no personal data.
 */
export function mindbodyBodyForLog(value: unknown, field = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => mindbodyBodyForLog(item, field))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, mindbodyBodyForLog(inner, name)]))
  }
  if (value === null || value === undefined) return value
  return isLogged(field) ? value : NOT_LOGGED
}

/** The names of the fields that hold something, for a line that may say no more than that. */
export function fieldNamesForLog(value: unknown): string {
  if (value === null || typeof value !== 'object') return 'none'
  const names = Object.entries(value).filter(([, inner]) => inner !== undefined).map(([name]) => name)
  return names.length > 0 ? names.join(', ') : 'none'
}
