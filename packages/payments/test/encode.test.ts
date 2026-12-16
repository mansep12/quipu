import * as S from "@stellar/stellar-sdk"
import { describe, expect, it } from "vitest"
import { addr, decodeGroup, decodePayment, hexBytes, i128, proofScVal, struct, u32, verifyingKeyScVal } from "../src/encode.ts"
import { CONTRACT } from "./helpers.ts"

const native = (v: S.xdr.ScVal) => S.scValToNative(v) as Record<string, unknown>

describe("encoding", () => {
  it("encodes amounts as i128 stroops", () => {
    expect(S.scValToNative(i128("12.5"))).toBe(125000000n)
    expect(i128("1").type).toBe("scvI128")
  })

  it("checks hex length and case", () => {
    expect(hexBytes("ab".repeat(32), 32, "root")).toBeTruthy()
    expect(() => hexBytes("ab".repeat(31), 32, "root")).toThrow(/root/)
    expect(() => hexBytes("AB".repeat(32), 32, "root")).toThrow(RangeError)
    expect(() => hexBytes("0x" + "ab".repeat(31), 32, "root")).toThrow(RangeError)
  })

  it("builds structs with sorted symbol keys", () => {
    const v = struct({ c: u32(3), a: u32(1), b: u32(2) })
    expect(Object.keys(native(v))).toEqual(["a", "b", "c"])
  })

  it("encodes a proof as {a, b, c} bytes", () => {
    const v = native(proofScVal({ a: "01".repeat(64), b: "02".repeat(128), c: "03".repeat(64) }))
    expect(Object.keys(v)).toEqual(["a", "b", "c"])
    expect((v.b as Buffer).length).toBe(128)
    expect(() => proofScVal({ a: "01".repeat(63), b: "02".repeat(128), c: "03".repeat(64) })).toThrow(/proof\.a/)
  })

  it("encodes the verifying key with 5 ic points", () => {
    const vk = { alpha: "aa".repeat(64), beta: "bb".repeat(128), gamma: "cc".repeat(128), delta: "dd".repeat(128), ic: Array.from({ length: 5 }, () => "ee".repeat(64)) }
    const v = native(verifyingKeyScVal(vk))
    expect(Object.keys(v)).toEqual(["alpha", "beta", "delta", "gamma", "ic"])
    expect((v.ic as unknown[]).length).toBe(5)
    expect(() => verifyingKeyScVal({ ...vk, ic: vk.ic.slice(1) })).toThrow(/5 ic/)
  })

  it("decodes a payment, with the status as a number or as a unit variant", () => {
    const fields = (status: S.xdr.ScVal) => ({
      group: u32(1),
      total: S.nativeToScVal(1_000_000_000n, { type: "i128" }),
      wages: S.nativeToScVal(600_000_000n, { type: "i128" }),
      mailbox: addr(CONTRACT),
      wait: S.nativeToScVal(120n, { type: "u64" }),
      deadline: S.nativeToScVal(1_800_000_000n, { type: "u64" }),
      round: u32(1),
      reports: u32(2),
      wait_ends: S.nativeToScVal(0n, { type: "u64" }),
      status,
    })
    const a = decodePayment(struct(fields(u32(3))))
    expect(a).toMatchObject({ group: 1, total: "100", wages: "60", wait: 120, deadline: 1_800_000_000, round: 1, reports: 2, waitEnds: 0, status: "Frozen", mailbox: CONTRACT })
    const b = decodePayment(struct(fields(S.xdr.ScVal.scvVec([S.xdr.ScVal.scvSymbol("Settled")]))))
    expect(b.status).toBe("Settled")
    expect(() => decodePayment(struct(fields(u32(9))))).toThrow(/status/)
  })

  it("decodes a group", () => {
    const g = decodeGroup(
      struct({
        company: addr(CONTRACT), contractor: addr(CONTRACT), token: addr(CONTRACT), company_payout: addr(CONTRACT), contractor_payout: addr(CONTRACT),
        root: hexBytes("ab".repeat(32), 32, "r"), members: u32(10), threshold: u32(2), approved: S.xdr.ScVal.scvBool(true),
      }),
    )
    expect(g).toMatchObject({ root: "ab".repeat(32), members: 10, threshold: 2, approved: true, token: CONTRACT })
  })
})
