/**
 * Calls `reload` every `everyMs`, for `forMs` at most, then stops by itself:
 * a tab left open is not a reason to keep asking. Returns how to stop sooner.
 */
export function reloadEvery(reload: () => void, everyMs: number, forMs: number): () => void {
  const until = Date.now() + forMs
  const timer = setInterval(() => {
    if (Date.now() >= until) clearInterval(timer)
    else reload()
  }, everyMs)
  return () => clearInterval(timer)
}
