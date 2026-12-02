// Where the time went, for work made of slow steps (Mindbody, mail, the
// database). One timer per piece of work; the caller logs the summary.

export interface StepTimer {
  /** Runs `work` and records how long it took under `name`. Time under one name adds up. */
  step<T>(name: string, work: () => Promise<T>): Promise<T>
  /** "client lookup 0.9 s · Mindbody sale 1.4 s", in the order the steps first ran. */
  summary(): string
  /** Time since the timer was made, steps or not: "2.5 s". */
  elapsed(): string
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/** `now` is a millisecond clock; only tests pass their own. */
export function stepTimer(now: () => number = () => performance.now()): StepTimer {
  const startedAt = now()
  const spent = new Map<string, number>()
  return {
    async step(name, work) {
      const from = now()
      try {
        return await work()
      } finally {
        spent.set(name, (spent.get(name) ?? 0) + (now() - from))
      }
    },
    summary: () => [...spent].map(([name, ms]) => `${name} ${seconds(ms)}`).join(' · '),
    elapsed: () => seconds(now() - startedAt),
  }
}
