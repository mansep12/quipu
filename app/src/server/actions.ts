import { randomUUID } from "node:crypto"
import { and, eq, or } from "drizzle-orm"
import { ContractError, toStroops } from "@levanta/payments"
import { events, payments as paymentsTable, webhookEvents, withdrawalAttempts } from "../db/schema"
import type { ReportInput, TxResult } from "../lib/types"
import type { ChainReader } from "./chain-reader"
import { REPORTS_PER_MINUTE, WITHDRAWAL_FAILED } from "./constants"
import { ApiError, logText } from "./errors"
import type { Limits } from "./limits"
import { withFunderLock, withPaymentLockWait } from "./locks"
import type { StepRunner } from "./steps"
import type { Deps } from "./types"

const LOCK_WAIT_MS = 30_000
/** Proof checks are CPU work: only a few at once. */
const MAX_CHECKS = 3
/** The network's history can be a few seconds behind its state. */
const HISTORY_LAG_MS = 2000

export function createActions(
  { database: { db, sql }, cfg, payments, classic, proofs, now, sleep }: Pick<Deps, "database" | "cfg" | "payments" | "classic" | "proofs" | "now" | "sleep">,
  chain: ChainReader,
  runner: StepRunner,
  limits: Limits,
  contractUrl: string,
) {
  const url = (hash: string | null) => (hash ? payments.txUrl(hash) : contractUrl)
  const load = async (id: number) => (await db.select().from(paymentsTable).where(eq(paymentsTable.id, id))).at(0)

  async function liveOrFail(id: number) {
    const p = await load(id)
    if (!p) throw new ApiError("not_found")
    if (p.contractPaymentId === null || p.stage === "enrolling" || p.stage === "preparing") throw new ApiError("wrong_status")
    return { p, cid: p.contractPaymentId }
  }

  type Chain = Awaited<ReturnType<ChainReader["payment"]>>
  interface ContractorAction {
    name: (round: number) => string
    kind: "declared" | "settled"
    /** Why the action cannot be done now, if it cannot. The contract checks the signature and the clock; this refuses early only what is plainly impossible. */
    refuse: (cp: Chain) => "wrong_status" | "too_late" | null
    /** True when its effect is already on the contract. `round` is the round this action opens. */
    happened: (cp: Chain, round: number) => boolean
    act: (cid: number) => Promise<{ hash: string | null }>
  }

  /** One contractor action on the contract: a step with its intent saved first, under the payment lock. */
  async function contractor(id: number, a: ContractorAction): Promise<TxResult> {
    const { cid } = await liveOrFail(id)
    const early = a.refuse(await chain.payment(cid, 0))
    if (early) throw new ApiError(early)

    const r = await withPaymentLockWait(sql, id, LOCK_WAIT_MS, sleep, now, async () => {
      // Read again inside the lock: another request may have just done this.
      const cp = await chain.payment(cid, 0)
      const refused = a.refuse(cp)
      if (refused) throw new ApiError(refused)
      const round = cp.round + 1
      const res = await runner.run(id, a.name(round), {
        check: async () => (a.happened(await chain.payment(cid, 0), round) ? { txHash: null } : null),
        run: async () => ({ txHash: (await a.act(cid)).hash }),
        events: () => [{ kind: a.kind, round: a.kind === "declared" ? round : cp.round }],
        rethrow: true,
      })
      chain.forget(cid)
      if (!res.done) throw new ApiError("busy")
      return res.txHash
    })
    if (!r.locked) throw new ApiError("busy")
    return { txUrl: url(r.value) }
  }

  const declare = (id: number) =>
    contractor(id, {
      name: (round) => `declare:${round}`,
      kind: "declared",
      refuse: (cp) => {
        if ((cp.status !== "Funded" && cp.status !== "Frozen") || cp.round >= 3) return "wrong_status"
        return now() / 1000 + cp.wait > cp.deadline ? "too_late" : null
      },
      happened: (cp, round) => cp.round >= round,
      act: (cid) => withFunderLock(sql, () => payments.contract.declare({ contractorSecret: cfg.demoContractorSecret, payment: cid })),
    })

  const settle = (id: number) =>
    contractor(id, {
      name: () => "settle",
      kind: "settled",
      refuse: (cp) => (cp.status === "Frozen" ? null : "wrong_status"),
      happened: (cp) => cp.status === "Settled",
      act: (cid) => withFunderLock(sql, () => payments.contract.settle({ payment: cid, contractorSecret: cfg.demoContractorSecret })),
    })

  /**
   * The transaction in which the network counted this code, if there is one. It tells nothing about who sent it.
   * Looked up twice when a transaction cannot be read yet.
   */
  async function countedIn(cid: number, code: string): Promise<string | null> {
    for (let look = 0; look < 2; look++) {
      if (look) await sleep(HISTORY_LAG_MS)
      let unread = false
      for (const hash of (await classic.eventTxs("hand_raised", cid)).reverse()) {
        const found = await classic.readReport(hash)
        if (found?.code === code) return hash
        unread ||= !found
      }
      if (!unread) break
    }
    return null
  }

  let checking = 0
  /** Relays a report. Not logged, not tied to any session, cookie or address. */
  async function report(input: ReportInput): Promise<TxResult> {
    if (!(await limits.allow("reports", REPORTS_PER_MINUTE))) throw new ApiError("busy")
    const { p, cid } = await liveOrFail(input.paymentId)

    const cp = await chain.payment(cid, 1000)
    if (cp.status === "Frozen") throw new ApiError("too_late")
    if (cp.status !== "Waiting") throw new ApiError("wrong_status")
    if (now() / 1000 > cp.waitEnds) throw new ApiError("too_late")

    // Check the proof here first: a wrong one would cost a transaction fee.
    if (checking >= MAX_CHECKS) throw new ApiError("busy")
    checking++
    let valid: boolean
    try {
      const [group, topic] = await Promise.all([chain.group(cp.group), chain.topic(cid, cp.round)])
      valid = await proofs.checkReport({ report: { proof: input.proof, code: input.code }, root: group.root, topic })
    } finally {
      checking--
    }
    if (!valid) throw new ApiError("invalid_proof")

    let sent: { hash: string | null; value: number }
    try {
      sent = await payments.contract.raiseHand({ payment: cid, report: { proof: input.proof, code: input.code } })
    } catch (e) {
      // The contract looks at the payment's status before it looks at the code. Once the payment froze or the wait
      // ended it can no longer say whether this report was counted, so a report whose answer was lost comes back
      // refused, even when it is the one that froze the payment. The network's history settles it.
      const moved = e instanceof ContractError && (e.codeName === "BadStatus" || e.codeName === "TooLate")
      if (e instanceof ContractError && !moved) throw e
      const hash = await countedIn(cid, input.code)
      if (!hash) throw e
      chain.forget(cid)
      sent = { hash, value: (await chain.payment(cid)).reports }
    }
    chain.forget(cid)
    // Only what the transaction already shows: the hash and the round. No link to anyone.
    // Under the payment lock, because a pass over the payment writes down the reports it finds on the contract:
    // whichever comes second must see what the first one wrote. If the lock never comes, that pass writes this one too.
    // Not awaited: the network already counted the report, and a pass can hold the lock for many seconds.
    void withPaymentLockWait(sql, p.id, LOCK_WAIT_MS, sleep, now, async () => {
      const rows = await db.select().from(events).where(and(eq(events.paymentId, p.id), eq(events.round, cp.round)))
      const hands = rows.filter((e) => e.kind === "hand_raised")
      const written = hands.some((e) => e.txHash !== null && e.txHash === sent.hash)
      // A pass that saw the report before the network listed its transaction wrote it down without one.
      const unnamed = hands.find((e) => e.txHash === null)
      if (!written && unnamed) await db.update(events).set({ txHash: sent.hash }).where(eq(events.id, unnamed.id))
      else if (!written && hands.length < (await chain.payment(cid, 0)).reports) await db.insert(events).values({ paymentId: p.id, kind: "hand_raised", round: cp.round, txHash: sent.hash })
      if (sent.value >= p.threshold && !rows.some((e) => e.kind === "frozen")) await db.insert(events).values({ paymentId: p.id, kind: "frozen", round: cp.round, txHash: sent.hash })
    }).catch((e: unknown) => console.error(`[levanta] payment ${p.id} report not written to the history: ${logText(e)}`))
    return { txUrl: url(sent.hash) }
  }

  /**
   * Operator: ask Fystack for the deposit. The key was fixed when the payment was created, and the step saves its intent before the request.
   * Asked again after Fystack itself reported a terminal failure and the mailbox is still short, it starts a new attempt with a new key,
   * saved before the request. In any other state nothing is requested.
   */
  async function requestDeposit(id: number): Promise<void> {
    const p = await load(id)
    if (!p) throw new ApiError("not_found")
    if (p.kind !== "real") throw new ApiError("wrong_status")
    if (p.stage !== "created") throw new ApiError("wrong_status")
    if (!p.depositRequested) {
      await db.update(paymentsTable).set({ depositRequested: true }).where(eq(paymentsTable.id, id))
      return
    }
    if (!p.withdrawalId) return

    const r = await withPaymentLockWait(sql, id, LOCK_WAIT_MS, sleep, now, async () => {
      // Read again under the lock: another request may have just started a new attempt.
      const cur = await load(id)
      if (!cur?.withdrawalId || cur.stage !== "created") return
      const w = await payments.withdrawalStatus(cfg.companyWalletId, cur.withdrawalId)
      await db.update(paymentsTable).set({ withdrawalStatus: w.status, withdrawalCheckedAt: new Date(now()) }).where(eq(paymentsTable.id, id))
      if (!WITHDRAWAL_FAILED.includes(w.status)) return
      if (toStroops(await classic.usdcBalance(cur.mailboxAddress!)) >= toStroops(cur.total)) return
      await db.transaction(async (tx) => {
        await tx.insert(withdrawalAttempts).values({ paymentId: id, attempt: cur.withdrawalAttempt, key: cur.withdrawalKey, withdrawalId: cur.withdrawalId!, status: w.status })
        await tx
          .update(paymentsTable)
          .set({ withdrawalKey: randomUUID(), withdrawalAttempt: cur.withdrawalAttempt + 1, withdrawalId: null, withdrawalStatus: null, withdrawalCheckedAt: null })
          .where(eq(paymentsTable.id, id))
      })
    })
    if (!r.locked) throw new ApiError("busy")
  }

  /** Signature first, then dedupe. Returns the payment to advance, if the event is about one. */
  async function webhook(rawBody: string, headers: Record<string, string>): Promise<number | null> {
    const ev = await payments.verifyWebhook(rawBody, headers)
    const fresh = await db.insert(webhookEvents).values({ key: ev.key }).onConflictDoNothing().returning({ key: webhookEvents.key })
    if (fresh.length === 0) return null
    const matches = [ev.withdrawalId ? eq(paymentsTable.withdrawalId, ev.withdrawalId) : undefined, ev.to ? eq(paymentsTable.mailboxAddress, ev.to) : undefined].filter((c) => c !== undefined)
    if (matches.length === 0) return null
    const [p] = await db.select().from(paymentsTable).where(or(...matches))
    if (!p) return null
    // Make the next pass ask Fystack for the real status instead of trusting the delivery.
    await db.update(paymentsTable).set({ withdrawalCheckedAt: null }).where(eq(paymentsTable.id, p.id))
    return p.id
  }

  return { declare, settle, report, requestDeposit, webhook }
}
