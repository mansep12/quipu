import { and, eq } from "drizzle-orm"
import { ContractError, scrub } from "@levanta/payments"
import type { Db } from "../db/client"
import { events, steps } from "../db/schema"
import { logText } from "./errors"
import type { Deps } from "./types"

/** A transaction lasts 60 seconds at most. After this long without a trace on the network, an unconfirmed send cannot land any more. */
const SAFE_AFTER_MS = 75_000

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
type EventKind = (typeof events.$inferInsert)["kind"]

export interface StepOutcome {
  txHash: string | null
  data?: Record<string, unknown>
}

export interface StepSpec {
  /**
   * True when sending again after an unknown outcome could do the same thing twice (a deposit, a new group).
   * Then, if the network shows nothing, resume waits until the first send can no longer land.
   */
  windowed?: boolean
  /** Looks at the network: has this step's effect already happened, whoever did it? */
  check?: () => Promise<StepOutcome | null>
  run: () => Promise<StepOutcome>
  /** History rows written in the same database transaction that marks the step done. */
  events?: (outcome: StepOutcome) => { kind: EventKind; round?: number }[]
  /** Other rows that must change together with the step (runs in the same transaction). */
  settle?: (tx: Tx, outcome: StepOutcome) => Promise<void>
  /** Hand the error to the caller (routes) instead of keeping it for a later retry (advance). */
  rethrow?: boolean
}

export type StepResult = ({ done: true } & StepOutcome) | { done: false; wakeAt: number }

const backoff = (attempts: number) => Math.min(60_000, 3_000 * 2 ** Math.min(attempts, 5))

/**
 * Runs one action with the intent saved first. It survives a crash at any point:
 * on resume the network is checked before anything is sent again.
 */
export function createStepRunner({ database: { db }, now }: Pick<Deps, "database" | "now">) {
  const where = (paymentId: number, name: string) => and(eq(steps.paymentId, paymentId), eq(steps.name, name))

  async function finish(paymentId: number, name: string, spec: StepSpec, outcome: StepOutcome): Promise<StepResult> {
    await db.transaction(async (tx) => {
      await tx
        .insert(steps)
        .values({ paymentId, name, state: "done", intentAt: now(), txHash: outcome.txHash, data: outcome.data ?? null })
        .onConflictDoUpdate({ target: [steps.paymentId, steps.name], set: { state: "done", txHash: outcome.txHash, data: outcome.data ?? null, lastError: null } })
      for (const e of spec.events?.(outcome) ?? []) await tx.insert(events).values({ paymentId, kind: e.kind, round: e.round ?? 0, txHash: outcome.txHash })
      await spec.settle?.(tx, outcome)
    })
    return { done: true, ...outcome }
  }

  async function run(paymentId: number, name: string, spec: StepSpec): Promise<StepResult> {
    const [row] = await db.select().from(steps).where(where(paymentId, name))
    if (row?.state === "done") return { done: true, txHash: row.txHash, data: row.data ?? undefined }

    const found = await spec.check?.()
    if (found) return finish(paymentId, name, spec, found)

    const t = now()
    if (row) {
      if (row.nextTryAt > t) return { done: false, wakeAt: row.nextTryAt }
      if (spec.windowed && row.intentAt > 0 && row.intentAt + SAFE_AFTER_MS > t) return { done: false, wakeAt: row.intentAt + SAFE_AFTER_MS }
    }

    // Intent first: if the process dies after this line, the next run knows something may have been sent.
    await db
      .insert(steps)
      .values({ paymentId, name, state: "intent", intentAt: t })
      .onConflictDoUpdate({ target: [steps.paymentId, steps.name], set: { intentAt: t } })

    let outcome: StepOutcome
    try {
      outcome = await spec.run()
    } catch (e) {
      const attempts = (row?.attempts ?? 0) + 1
      const nextTryAt = now() + backoff(attempts)
      // A contract rejection comes from the simulation: nothing was sent, so there is no window to wait out.
      await db
        .update(steps)
        .set({ attempts, nextTryAt, lastError: scrub(e instanceof Error ? e.message : String(e)), ...(e instanceof ContractError ? { intentAt: 0 } : {}) })
        .where(where(paymentId, name))
      if (spec.rethrow) throw e
      console.error(`[levanta] payment ${paymentId} step ${name} failed: ${logText(e)}`)
      return { done: false, wakeAt: nextTryAt }
    }
    return finish(paymentId, name, spec, outcome)
  }

  const inState = (paymentId: number, state: "done" | "intent") => db.select().from(steps).where(and(eq(steps.paymentId, paymentId), eq(steps.state, state)))

  return {
    run,
    /** Finished steps whose name starts with `prefix`. */
    done: async (paymentId: number, prefix: string) => (await inState(paymentId, "done")).filter((r) => r.name.startsWith(prefix)),
    pending: (paymentId: number) => inState(paymentId, "intent"),
    get: async (paymentId: number, name: string) => (await db.select().from(steps).where(where(paymentId, name))).at(0),
  }
}
export type StepRunner = ReturnType<typeof createStepRunner>
