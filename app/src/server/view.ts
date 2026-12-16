import { count, desc, eq } from "drizzle-orm"
import { events, joined, payments as paymentsTable, simulatedMembers } from "../db/schema"
import type { PaymentEvent, PaymentStatus, PaymentView } from "../lib/types"
import type { ChainReader } from "./chain-reader"
import { ApiError } from "./errors"
import type { Deps } from "./types"

const STATUS: Record<string, PaymentStatus> = {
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
  if (["PENDING", "FUNDING_GAS", "EXECUTED"].includes(status)) return "sending"
  return "failed"
}

export function createView({ database: { db }, payments, cfg }: Pick<Deps, "database" | "payments" | "cfg">, chain: ChainReader) {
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

    let enrolled = p.members
    if (!p.memberList) {
      const [sim] = await db.select({ n: count() }).from(simulatedMembers).where(eq(simulatedMembers.paymentId, id))
      const [real] = await db.select({ n: count() }).from(joined).where(eq(joined.paymentId, id))
      enrolled = (sim?.n ?? 0) + (real?.n ?? 0)
    }

    // The state shown is the contract's as soon as the mailbox is locked and the payment exists there.
    const onChain = p.contractPaymentId !== null && p.stage !== "enrolling" && p.stage !== "preparing"
    const cp = onChain ? await chain.payment(p.contractPaymentId!) : null
    const status: PaymentStatus = cp ? (STATUS[cp.status] ?? "created") : p.stage === "enrolling" ? "enrolling" : "preparing"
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

  return { get, contractUrl }
}
export type View = ReturnType<typeof createView>
