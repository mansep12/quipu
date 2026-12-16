import * as S from "@stellar/stellar-sdk"
import { fromStroops, toStroops } from "./amounts.ts"
import { STATUSES, type GroupView, type PaymentStatus, type PaymentView, type ReportInput } from "./types.ts"

const sym = (s: string) => S.xdr.ScVal.scvSymbol(s)

export function hexBytes(hex: string, length: number, what: string): S.xdr.ScVal {
  if (!new RegExp(`^[0-9a-f]{${length * 2}}$`).test(hex)) throw new RangeError(`${what} must be ${length * 2} lowercase hex characters`)
  return S.xdr.ScVal.scvBytes(Buffer.from(hex, "hex"))
}
export const addr = (a: string) => new S.Address(a).toScVal()
export const u32 = (n: number) => S.nativeToScVal(n, { type: "u32" })
export const u64 = (n: number) => S.nativeToScVal(BigInt(n), { type: "u64" })
export const i128 = (amount: string) => S.nativeToScVal(toStroops(amount), { type: "i128" })
export const i128Raw = (n: bigint) => S.nativeToScVal(n, { type: "i128" })

/** A Soroban struct: a map with symbol keys in sorted order. */
export function struct(fields: Record<string, S.xdr.ScVal>): S.xdr.ScVal {
  return S.xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new S.xdr.ScMapEntry({ key: sym(k), val: fields[k]! })),
  )
}

export function proofScVal(proof: ReportInput["proof"]): S.xdr.ScVal {
  return struct({ a: hexBytes(proof.a, 64, "proof.a"), b: hexBytes(proof.b, 128, "proof.b"), c: hexBytes(proof.c, 64, "proof.c") })
}

export interface VerifyingKeyJson {
  alpha: string
  beta: string
  gamma: string
  delta: string
  ic: string[]
}
export function verifyingKeyScVal(vk: VerifyingKeyJson): S.xdr.ScVal {
  if (vk.ic.length !== 5) throw new RangeError("verifying key must have 5 ic points")
  return struct({
    alpha: hexBytes(vk.alpha, 64, "alpha"),
    beta: hexBytes(vk.beta, 128, "beta"),
    gamma: hexBytes(vk.gamma, 128, "gamma"),
    delta: hexBytes(vk.delta, 128, "delta"),
    ic: S.xdr.ScVal.scvVec(vk.ic.map((p, i) => hexBytes(p, 64, `ic[${i}]`))),
  })
}

type Fields = Record<string, unknown>
const hex = (b: unknown) => Buffer.from(b as Uint8Array).toString("hex")
const num = (n: unknown) => Number(n as number | bigint)

function statusOf(v: unknown): PaymentStatus {
  // `u32` discriminant, or the unit-variant form `["Funded"]`
  const name = typeof v === "number" ? STATUSES[v] : Array.isArray(v) ? v[0] : typeof v === "string" ? v : undefined
  if (!STATUSES.includes(name as PaymentStatus)) throw new RangeError(`unknown payment status ${JSON.stringify(v)}`)
  return name as PaymentStatus
}

export function decodePayment(v: S.xdr.ScVal): PaymentView {
  const p = S.scValToNative(v) as Fields
  return {
    group: num(p.group),
    total: fromStroops(p.total as bigint),
    wages: fromStroops(p.wages as bigint),
    mailbox: String(p.mailbox),
    wait: num(p.wait),
    deadline: num(p.deadline),
    round: num(p.round),
    reports: num(p.reports),
    waitEnds: num(p.wait_ends),
    status: statusOf(p.status),
  }
}

export function decodeGroup(v: S.xdr.ScVal): GroupView {
  const g = S.scValToNative(v) as Fields
  return {
    company: String(g.company),
    contractor: String(g.contractor),
    token: String(g.token),
    companyPayout: String(g.company_payout),
    contractorPayout: String(g.contractor_payout),
    root: hex(g.root),
    members: num(g.members),
    threshold: num(g.threshold),
    approved: Boolean(g.approved),
  }
}
