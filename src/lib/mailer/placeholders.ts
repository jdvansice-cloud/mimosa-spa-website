// Addresses the desks type when a client has none ("editar.correo@hotmail.com"
// and the like): they reach nobody, so no offer email goes to them.

const PLACEHOLDER_LOCAL = /^(editar[._-]?correo|no[._-]?e?mail|sin[._-]?correo)\d*$/

export function isPlaceholderEmail(email: string): boolean {
  const local = email.trim().toLowerCase().split('@')[0] ?? ''
  return PLACEHOLDER_LOCAL.test(local)
}
