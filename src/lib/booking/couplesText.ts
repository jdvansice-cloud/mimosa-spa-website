// The words a booking for two shows: WhatsApp's services line and the email's
// one line per person. Add-ons follow their treatment with " + ".

const personText = (names: string[]) => names.join(' + ')

/** WhatsApp's services line for two: today's text without add-ons, one part per person with them. */
export function couplesServicesText(companionName: string, mine: string[], theirs: string[]): string {
  const both = mine.length > 1 || theirs.length > 1 ? `${personText(mine)} / ${personText(theirs)}` : `${personText(mine)} + ${personText(theirs)}`
  return `\u{1F491} Cita en pareja con ${companionName}: ${both}`
}

/** One line per person for the email and the reschedule notice: "A + a". */
export function couplesPersonLines(mine: string[], theirs: string[]): [string, string] {
  return [personText(mine), personText(theirs)]
}
