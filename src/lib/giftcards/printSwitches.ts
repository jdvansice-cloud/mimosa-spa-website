/**
 * What the print page lets the pick-up spa's desk (or a full admin) switch on
 * a label before printing. Only what the label draws: the recipient's name has
 * not been printed since 27 May 2026 (staff write it on the holder by hand),
 * so `print_recipient` stays a stored column with no switch.
 */
export type PrintKey = 'print_amount' | 'print_message' | 'print_treatments'

export const PRINT_SWITCHES: ReadonlyArray<{ key: PrintKey; label: string }> = [
  { key: 'print_amount', label: 'Imprimir el monto' },
  { key: 'print_message', label: 'Imprimir el mensaje' },
  { key: 'print_treatments', label: 'Imprimir los tratamientos incluidos' },
]
