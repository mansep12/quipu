import type { GroupView, PaymentView as ChainPayment } from "@levanta/payments"
import type { Deps } from "./types"

const TTL_MS = 1500

/**
 * Reads the contract with a short cache so many browsers polling one payment cost one network call.
 * A group never changes after approval and a topic never changes within a round, so those are kept longer.
 */
export function createChainReader({ payments, now }: Pick<Deps, "payments" | "now">) {
  const fresh = new Map<number, { at: number; value: Promise<ChainPayment> }>()
  const groups = new Map<number, GroupView>()
  const topics = new Map<string, string>()

  /** `maxAgeMs` is the oldest answer accepted; 0 forces a read. */
  function payment(id: number, maxAgeMs = TTL_MS): Promise<ChainPayment> {
    const hit = fresh.get(id)
    if (hit && now() - hit.at <= maxAgeMs) return hit.value
    const value = payments.contract.getPayment(id)
    fresh.set(id, { at: now(), value })
    // A failed read must not be served again.
    value.catch(() => fresh.get(id)?.value === value && fresh.delete(id))
    return value
  }

  return {
    payment,
    forget: (id: number) => void fresh.delete(id),
    async group(id: number): Promise<GroupView> {
      const hit = groups.get(id)
      if (hit?.approved) return hit
      const g = await payments.contract.getGroup(id)
      groups.set(id, g)
      return g
    },
    /** Topic of `round`. The contract only answers for its current round, so it is cached only when the round did not move during the read. */
    async topic(id: number, round: number): Promise<string> {
      const key = `${id}:${round}`
      const hit = topics.get(key)
      if (hit) return hit
      const t = await payments.contract.topic(id)
      if ((await payment(id, 0)).round === round) topics.set(key, t)
      return t
    },
  }
}
export type ChainReader = ReturnType<typeof createChainReader>
