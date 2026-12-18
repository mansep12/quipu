import { and, asc, count, desc, eq } from "drizzle-orm"
import { events, joined, payments as paymentsTable, simulatedMembers } from "../db/schema"
import type { PaymentEvent, PaymentStatus, PaymentView, RaisedHand, RaisedHands } from "../lib/types"
import type { PaymentStatus as ContractStatus } from "@levanta/payments"
import type { ChainReader } from "./chain-reader"
import { WITHDRAWAL_FAILED } from "./constants"
import { ApiError } from "./errors"
import type { Deps } from "./types"

const STATUS: Record<ContractStatus, PaymentStatus> = {
  Created: "created",
  Funded: "funded",
  Waiting: "waiting",
  Frozen: "frozen",
  Paid: "paid",
  Settled: "settled",
  Refunded: "refunded",
}

function withdrawalOf(kind: string, requested: boolean, status: string | null, live: boolean): PaymentView["withdrawal"] {
  if (kind === "demo" || !requested || !status) return "none"
  if (live || status === "SUCCESS") return "done"
  if (status === "PENDING_APPROVAL") return "waiting_approval"
  return WITHDRAWAL_FAILED.includes(status) ? "failed" : "sending"
}

export function createView({ database: { db }, payments, classic, cfg }: Pick<Deps, "database" | "payments" | "classic" | "cfg">, chain: ChainReader) {
  const contractUrl = `https://stellar.expert/explorer/testnet/contract/${cfg.contractId}`

  async function get(id: number): Promise<PaymentView> {
    const [p] = await db.select().from(paymentsTable).where(eq(paymentsTable.id, id))
    if (!p) throw new ApiError("not_found")

    const rows = await db.select().from(events).where(eq(events.paymentId, id)).orderBy(desc(events.id))
    const history: PaymentEvent[] = rows.map((e) => ({
      kind: e.kind,
      at: e.at.toISOString(),
      round: e.round,
      txUrl: e.txHash ? payments.txUrl(e.txHash) : contractUrl,
    }))

    const [sim] = await db.select({ n: count() }).from(simulatedMembers).where(eq(simulatedMembers.paymentId, id))
    const simulated = sim?.n ?? 0
    let enrolled = p.members
    if (!p.memberList) {
      const [real] = await db.select({ n: count() }).from(joined).where(eq(joined.paymentId, id))
      enrolled = simulated + (real?.n ?? 0)
    }

    // The state shown is the contract's as soon as the mailbox is locked and the payment exists there.
    const onChain = p.contractPaymentId !== null && p.stage !== "enrolling" && p.stage !== "preparing"
    const cp = onChain ? await chain.payment(p.contractPaymentId!) : null
    const status: PaymentStatus = cp ? STATUS[cp.status] : p.stage === "enrolling" ? "enrolling" : "preparing"
    const round = cp?.round ?? 0

    return {
      id: p.id,
      groupId: p.id,
      serviceName: p.serviceName,
      companyName: p.companyName,
      contractorName: p.contractorName,
      total: p.total,
      wages: p.wages,
      status,
      round,
      reports: cp?.reports ?? 0,
      threshold: p.threshold,
      members: p.members,
      simulatedMembers: simulated,
      enrolled,
      waitSeconds: p.waitSeconds,
      topic: cp && round > 0 ? await chain.topic(p.contractPaymentId!, round) : "",
      waitEndsAt: cp && cp.waitEnds > 0 ? new Date(cp.waitEnds * 1000).toISOString() : null,
      deadline: cp ? new Date(cp.deadline * 1000).toISOString() : p.deadline ? new Date(p.deadline * 1000).toISOString() : null,
      mailbox: onChain ? p.mailboxAddress : null,
      contractUrl,
      simulatedDeposit: p.kind === "demo",
      withdrawal: withdrawalOf(p.kind, p.depositRequested, p.withdrawalStatus, status !== "created" && status !== "preparing" && status !== "enrolling"),
      history,
    }
  }

  /** A transaction never changes, so each one is read from the network once. */
  const reports = new Map<string, RaisedHand["onNetwork"]>()

  /** What anyone can find out about each report, taken from the network and not from this server. */
  async function hands(id: number): Promise<RaisedHands> {
    const [p] = await db.select({ id: paymentsTable.id }).from(paymentsTable).where(eq(paymentsTable.id, id))
    if (!p) throw new ApiError("not_found")
    const rows = await db.select().from(events).where(and(eq(events.paymentId, id), eq(events.kind, "hand_raised"))).orderBy(asc(events.id))
    return {
      hands: await Promise.all(
        rows.map(async (e): Promise<RaisedHand> => {
          if (e.txHash && !reports.has(e.txHash)) {
            const read = await classic.readReport(e.txHash)
            if (read) reports.set(e.txHash, read)
          }
          return { at: e.at.toISOString(), round: e.round, txUrl: e.txHash ? payments.txUrl(e.txHash) : contractUrl, onNetwork: (e.txHash && reports.get(e.txHash)) || null }
        }),
      ),
    }
  }

  return { get, hands, contractUrl }
}
