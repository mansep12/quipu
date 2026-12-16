import { and, count, eq, gt, ne, sql } from "drizzle-orm"
import { invitations, joined, payments as paymentsTable, simulatedMembers } from "../db/schema"
import type { InvitationPreview, PaymentCreated, UseInvitationResult } from "../lib/types"
import { DEMO, MAX_MEMBERS, MIN_MEMBERS, NAMES } from "./constants"
import { newInvitationCode, sha256Hex, shuffle } from "./crypto"
import { ApiError } from "./errors"
import type { Deps } from "./types"

const CANONICAL_BELOW = 21888242871839275222246405745257275088548364400416034343698204186575808495617n

export interface NewPayment {
  kind: "demo" | "real"
  total: string
  wages: string
  waitSeconds: number
  /** People who will use an invitation; the rest of the list is simulated. */
  realPeople: number
}

/** Payments, their lists of members and invitations. Nothing here remembers who joined when. */
export function createSignup({ database: { db }, proofs, now }: Pick<Deps, "database" | "proofs" | "now">) {
  async function create(input: NewPayment): Promise<PaymentCreated> {
    const members = input.kind === "demo" ? DEMO.members : Math.min(MAX_MEMBERS, Math.max(MIN_MEMBERS, input.realPeople))
    const threshold = input.kind === "demo" ? DEMO.threshold : members >= 15 ? 3 : 2
    const simulated = Array.from({ length: members - input.realPeople }, () => proofs.newIdentity())
    const codes = Array.from({ length: input.realPeople }, newInvitationCode)

    const paymentId = await db.transaction(async (tx) => {
      // One at a time, so the counts below cannot be beaten by two requests together.
      await tx.execute(sql`select pg_advisory_xact_lock(5, 0)`)
      if (input.kind === "demo") {
        const t = now()
        const [recent] = await tx.select({ n: count() }).from(paymentsTable).where(and(eq(paymentsTable.kind, "demo"), gt(paymentsTable.createdAt, new Date(t - 60_000))))
        const [open] = await tx.select({ n: count() }).from(paymentsTable).where(and(eq(paymentsTable.kind, "demo"), ne(paymentsTable.stage, "done"), gt(paymentsTable.createdAt, new Date(t - DEMO.openForMs))))
        if ((recent?.n ?? 0) >= DEMO.perMinute || (open?.n ?? 0) >= DEMO.open) throw new ApiError("busy")
      }
      const [row] = await tx
        .insert(paymentsTable)
        .values({
          kind: input.kind,
          serviceName: NAMES.service,
          companyName: NAMES.company,
          contractorName: NAMES.contractor,
          total: input.total,
          wages: input.wages,
          waitSeconds: input.waitSeconds,
          members,
          threshold,
          createdAt: new Date(now()),
        })
        .returning({ id: paymentsTable.id })
      const id = row!.id
      if (simulated.length) await tx.insert(simulatedMembers).values(simulated.map((s, slot) => ({ paymentId: id, commitment: s.commitment, secret: s.secret, slot })))
      if (codes.length) await tx.insert(invitations).values(codes.map((c) => ({ paymentId: id, codeHash: sha256Hex(c) })))
      return id
    })
    return { paymentId, invitations: codes }
  }

  async function preview(code: string): Promise<InvitationPreview> {
    const [row] = await db
      .select({ paymentId: invitations.paymentId, used: invitations.used, threshold: paymentsTable.threshold, members: paymentsTable.members })
      .from(invitations)
      .innerJoin(paymentsTable, eq(paymentsTable.id, invitations.paymentId))
      .where(eq(invitations.codeHash, sha256Hex(code)))
    if (!row) throw new ApiError("not_found")
    return row
  }

  async function use(code: string, commitment: string): Promise<UseInvitationResult> {
    if (BigInt("0x" + commitment) >= CANONICAL_BELOW || BigInt("0x" + commitment) === 0n) throw new ApiError("invalid_input")
    return db.transaction(async (tx) => {
      const [inv] = await tx.select().from(invitations).where(eq(invitations.codeHash, sha256Hex(code))).for("update")
      if (!inv) throw new ApiError("not_found")
      const [p] = await tx.select().from(paymentsTable).where(eq(paymentsTable.id, inv.paymentId)).for("update")
      if (!p) throw new ApiError("not_found")
      if (inv.used) throw new ApiError("invitation_used")
      if (p.stage !== "enrolling" || p.memberList) throw new ApiError("list_closed")

      const known = [
        ...(await tx.select({ c: simulatedMembers.commitment }).from(simulatedMembers).where(eq(simulatedMembers.paymentId, p.id))),
        ...(await tx.select({ c: joined.commitment }).from(joined).where(eq(joined.paymentId, p.id))),
      ].map((r) => r.c)
      if (known.includes(commitment)) throw new ApiError("invalid_input")

      await tx.update(invitations).set({ used: true }).where(eq(invitations.id, inv.id))
      if (known.length + 1 === p.members) {
        // The list is full: mix real and simulated commitments once and keep that order from now on.
        await tx.update(paymentsTable).set({ memberList: shuffle([...known, commitment]), stage: "preparing" }).where(eq(paymentsTable.id, p.id))
        await tx.delete(joined).where(eq(joined.paymentId, p.id))
      } else {
        await tx.insert(joined).values({ paymentId: p.id, commitment })
      }
      return { groupId: p.id, paymentId: p.id, threshold: p.threshold, members: p.members }
    })
  }

  /** Commitments in their final order. While the list is open: everyone enrolled so far, sorted, so neither the order of arrival nor who is simulated shows. */
  async function members(groupId: number): Promise<string[]> {
    const [p] = await db.select().from(paymentsTable).where(eq(paymentsTable.id, groupId))
    if (!p) throw new ApiError("not_found")
    if (p.memberList) return p.memberList
    const open = [
      ...(await db.select({ c: simulatedMembers.commitment }).from(simulatedMembers).where(eq(simulatedMembers.paymentId, p.id))),
      ...(await db.select({ c: joined.commitment }).from(joined).where(eq(joined.paymentId, p.id))),
    ].map((r) => r.c)
    return open.sort()
  }

  return { create, preview, use, members }
}
export type Signup = ReturnType<typeof createSignup>
