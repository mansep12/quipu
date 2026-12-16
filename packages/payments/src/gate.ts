/**
 * Fystack rejects two requests to the same method and path in the same second, because its
 * signature leaves out the query. Every Fystack request goes through here: calls with the same
 * key run one after another, at least `gapMs` apart.
 */
export function createGate(opts: { gapMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
  const gapMs = opts.gapMs ?? 1100
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const tails = new Map<string, Promise<unknown>>()
  const lastStart = new Map<string, number>()

  return function run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = tails.get(key) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const wait = (lastStart.get(key) ?? -Infinity) + gapMs - now()
        if (wait > 0) await sleep(wait)
        lastStart.set(key, now())
        return fn()
      })
    const settled = next.catch(() => undefined)
    tails.set(key, settled)
    void settled.then(() => tails.get(key) === settled && tails.delete(key))
    return next
  }
}
