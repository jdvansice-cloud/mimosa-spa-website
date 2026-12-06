// Test double for `next/cache` that keeps answers the way Next's data cache
// does, for tests about WHAT a cached reader lets the cache keep. (The other
// tests replace `unstable_cache` with a plain pass-through, which keeps nothing.)
// As in next/dist/server/web/spec-extension/unstable-cache.js (16.3.6): the
// answer of a reader that returned is stored as JSON under its key and handed
// out again without reading; a reader that threw leaves nothing behind, so the
// next call reads again.
// Not modelled: an entry going stale after `revalidate` seconds. Next then
// hands out the old answer while it reads again, and keeps the old answer when
// that read throws.
// Test-only: nothing under src/ outside *.test.ts imports this.

const kept = new Map<string, string>()

/** Empties the cache: call it before each test. */
export const forgetKeptAnswers = () => kept.clear()

export const nextCacheModule = {
  unstable_cache:
    <A extends unknown[], R>(read: (...args: A) => Promise<R>, keyParts: string[] = []) =>
    async (...args: A): Promise<R> => {
      const key = JSON.stringify([keyParts, args])
      const stored = kept.get(key)
      if (stored !== undefined) return JSON.parse(stored) as R
      const answer = await read(...args)
      kept.set(key, JSON.stringify(answer))
      return answer
    },
  revalidateTag: () => kept.clear(),
}
