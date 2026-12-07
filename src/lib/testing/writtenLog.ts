// What a test's code wrote to the server log. Test-only: nothing under src/
// outside *.test.ts imports this.

import { vi } from 'vitest'
import { inspect } from 'node:util'

/**
 * Silences the console for the test and hands back a reader of everything that
 * was written to it, as the console would print it: an object is opened, so a
 * value inside one is found by a test that looks for it.
 */
export function captureLog(): () => string {
  const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {})
  )
  return () =>
    spies
      .flatMap((spy) => spy.mock.calls)
      .map((args) => args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 10 }))).join(' '))
      .join('\n')
}
