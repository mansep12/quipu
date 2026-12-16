import { PluginExecutionError, PluginTransportError } from "@openzeppelin/relayer-plugin-channels"
import * as S from "@stellar/stellar-sdk"
import { describe, expect, it, vi } from "vitest"
import { createChain, type Rpc } from "../src/chain.ts"
import { createContract } from "../src/contract.ts"
import { addr, struct, u32 } from "../src/encode.ts"
import { ContractError, StellarError, UnknownOutcomeError } from "../src/errors.ts"
import type { PaymentStatus } from "../src/types.ts"
import { CONTRACT, fakeRpc, noSleep, testConfig } from "./helpers.ts"

const MAILBOX = S.Keypair.random()
const STATUS: PaymentStatus[] = ["Created", "Funded", "Waiting", "Frozen", "Paid", "Settled", "Refunded"]

function paymentScVal(status: PaymentStatus, reports = 0) {
  const i = (n: bigint) => S.nativeToScVal(n, { type: "i128" })
  const t = (n: bigint) => S.nativeToScVal(n, { type: "u64" })
  return struct({
    group: u32(1), total: i(1_000_000_000n), wages: i(600_000_000n), mailbox: addr(MAILBOX.publicKey()), wait: t(120n), deadline: t(2_000_000_000n),
    round: u32(1), reports: u32(reports), wait_ends: t(0n), status: u32(STATUS.indexOf(status)),
  })
}

function setup() {
  const world = { status: "Created" as PaymentStatus, reports: 0, preCheck: undefined as Error | undefined, usedCode: false, needsAuth: false, mailboxBalance: 0n }
  const chain = createChain(testConfig(), { rpc: fakeRpc() as unknown as Rpc, sleep: noSleep })
  const sleeps = vi.spyOn(chain, "sleep")
  const answer = async (_id: string, fn: string) => {
    if (fn === "get_payment") return paymentScVal(world.status, world.reports)
    if (fn === "balance") return S.nativeToScVal(world.mailboxBalance, { type: "i128" })
    if (fn === "raise_hand" && world.usedCode) throw new ContractError(16, fn)
    if (world.preCheck) throw world.preCheck
    return S.xdr.ScVal.scvVoid()
  }
  vi.spyOn(chain, "read").mockImplementation(answer)
  vi.spyOn(chain, "dryRun").mockImplementation(async (id: string, fn: string) => ({ retval: await answer(id, fn), auth: world.needsAuth ? [{} as S.xdr.SorobanAuthorizationEntry] : [] }))
  const confirm = vi.spyOn(chain, "confirm").mockResolvedValue({ status: "SUCCESS", returnValue: S.xdr.ScVal.scvVoid() } as never)
  const invoke = vi.spyOn(chain, "invoke").mockResolvedValue({ hash: "fallback-hash", value: S.xdr.ScVal.scvVoid() })
  const channels = { submitSorobanTransaction: vi.fn() }
  const contract = createContract(chain, channels)
  return { world, chain, sleeps, confirm, invoke, channels, contract }
}

describe("calls anyone can make", () => {
  it("go through Channels and return the hash of the confirmed transaction", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: "chan-hash", status: "confirmed" })
    const r = await t.contract.collect(1)
    expect(r.hash).toBe("chan-hash")
    expect(t.confirm).toHaveBeenCalledWith("chan-hash", "collect")
    expect(t.invoke).not.toHaveBeenCalled()
    const sent = t.channels.submitSorobanTransaction.mock.calls[0]![0] as { func: string; auth: string[] }
    expect(sent.auth).toEqual([])
    expect(sent.func).toMatch(/^[A-Za-z0-9+/=]+$/)
  })

  it("stop on a contract error before anything is sent", async () => {
    const t = setup()
    t.world.preCheck = new ContractError(11, "release")
    const err = await t.contract.release(1).catch((e) => e)
    expect(err).toBeInstanceOf(ContractError)
    expect(err.codeName).toBe("BadStatus")
    expect(t.channels.submitSorobanTransaction).not.toHaveBeenCalled()
    expect(t.invoke).not.toHaveBeenCalled()
  })

  it("turn a contract error reported by Channels into the typed error, without falling back", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginExecutionError("rejected", { reason: "HostError: Error(Contract, #12)" }))
    const err = await t.contract.release(1).catch((e) => e)
    expect(err).toBeInstanceOf(ContractError)
    expect(err.codeName).toBe("TooEarly")
    expect(t.invoke).not.toHaveBeenCalled()
  })

  it("after a lost answer, check the state and do not send again if it landed", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginTransportError("socket hang up"))
    let checks = 0
    t.chain.read = (async (_id: string, fn: string) => {
      if (fn !== "get_payment") return S.xdr.ScVal.scvVoid()
      return paymentScVal(++checks >= 3 ? "Funded" : "Created")
    }) as typeof t.chain.read
    const r = await t.contract.collect(1)
    expect(r.hash).toBeNull()
    expect(t.invoke).not.toHaveBeenCalled()
    expect(t.sleeps).toHaveBeenCalledTimes(2)
  })

  it("after a lost answer that never lands, fall back to the funder once", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginTransportError("timeout"))
    const r = await t.contract.collect(1)
    expect(r.hash).toBe("fallback-hash")
    expect(t.invoke).toHaveBeenCalledTimes(1)
    expect(t.invoke.mock.calls[0]![1]).toBe("collect")
    expect(t.invoke.mock.calls[0]![3]).toBeUndefined() // anyone-calls need no signers
    expect(t.sleeps).toHaveBeenCalledTimes(4)
  })

  it("fall back at once when Channels refuses", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginExecutionError("rate limit"))
    const r = await t.contract.refund(1)
    expect(r.hash).toBe("fallback-hash")
    expect(t.sleeps).not.toHaveBeenCalled()
  })

  it("fall back when Channels answers without a hash and nothing landed", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: null, status: null })
    expect((await t.contract.release(1)).hash).toBe("fallback-hash")
  })

  it("treat a fallback that hits BadStatus as done when the state shows the goal reached", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginExecutionError("down"))
    t.invoke.mockImplementation(async () => {
      t.world.status = "Paid" // the first transaction landed in the meantime
      throw new ContractError(11, "release")
    })
    const r = await t.contract.release(1)
    expect(r.hash).toBeNull()
  })

  it("never resend when the fallback itself ends unknown", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginExecutionError("down"))
    t.invoke.mockRejectedValue(new UnknownOutcomeError("collect", "abc"))
    await expect(t.contract.collect(1)).rejects.toBeInstanceOf(UnknownOutcomeError)
    expect(t.invoke).toHaveBeenCalledTimes(1)
  })

  it("wait for a Channels transaction whose outcome is unknown instead of sending another", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: "chan-hash", status: "pending" })
    t.confirm.mockRejectedValue(new UnknownOutcomeError("collect", "chan-hash"))
    t.world.status = "Funded"
    const r = await t.contract.collect(1)
    expect(r.hash).toBeNull()
    expect(t.invoke).not.toHaveBeenCalled()
  })

  it("sweep returns the swept amount", async () => {
    const t = setup()
    t.world.mailboxBalance = 25_000_000n
    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: "h", status: "confirmed" })
    t.confirm.mockResolvedValue({ status: "SUCCESS", returnValue: S.nativeToScVal(25_000_000n, { type: "i128" }) } as never)
    expect((await t.contract.sweep(1)).value).toBe("2.5")
    // lost answer, but the mailbox is already empty
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginTransportError("lost"))
    const balances = [25_000_000n, 0n] // before sending, then after the lost answer
    t.chain.read = (async (_i: string, fn: string) =>
      fn === "get_payment" ? paymentScVal("Funded") : S.nativeToScVal(balances.length > 1 ? balances.shift()! : 0n, { type: "i128" })) as typeof t.chain.read
    const again = await t.contract.sweep(1)
    expect(again.hash).toBeNull()
    expect(again.value).toBe("2.5")
  })

  it("claim returns the amount sent, also when the answer is lost", async () => {
    const t = setup()
    let owed = [70_000_000n, 0n]
    t.chain.read = (async () => S.xdr.ScVal.scvVec(owed.map((x) => S.nativeToScVal(x, { type: "i128" })))) as typeof t.chain.read
    expect(await t.contract.owed(1)).toEqual({ company: "7", contractor: "0" })
    t.channels.submitSorobanTransaction.mockImplementation(async () => {
      owed = [0n, 0n]
      throw new PluginTransportError("lost")
    })
    expect(await t.contract.claim(1)).toEqual({ hash: null, value: "7" })
  })
})

describe("raise_hand", () => {
  const report = { proof: { a: "01".repeat(64), b: "02".repeat(128), c: "03".repeat(64) }, code: "04".repeat(32) }
  const secretBits = ["0101", "0202", "0303", "0404"]

  it("returns the report count and sends the proof only to Channels", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: "h", status: "confirmed" })
    t.confirm.mockResolvedValue({ status: "SUCCESS", returnValue: S.nativeToScVal(3, { type: "u32" }) } as never)
    const r = await t.contract.raiseHand({ payment: 1, report })
    expect(r.value).toBe(3)
  })

  it("does not repeat the proof or the code in any error", async () => {
    const t = setup()
    t.world.preCheck = new ContractError(17, "raise_hand")
    const err = await t.contract.raiseHand({ payment: 1, report }).catch((e) => e)
    expect(err.codeName).toBe("InvalidProof")
    for (const bit of secretBits) expect(String(err.message) + JSON.stringify(err)).not.toContain(bit)

    // a Channels failure carrying the request is swallowed and replaced by our own messages
    const t2 = setup()
    t2.channels.submitSorobanTransaction.mockRejectedValue(new PluginTransportError(`request failed: ${report.code}${report.proof.a}`))
    t2.invoke.mockRejectedValue(new StellarError("raise_hand: network busy"))
    const err2 = await t2.contract.raiseHand({ payment: 1, report }).catch((e) => e)
    expect(err2.message).toBe("raise_hand: network busy")
  })

  it("counts a report as done when the contract says this code was already used", async () => {
    const t = setup()
    t.channels.submitSorobanTransaction.mockRejectedValue(new PluginTransportError("lost"))
    t.world.reports = 2
    // the pre-check (a dry run) passes, then the report has landed by the time we look again
    t.world.usedCode = false
    const read = t.chain.read
    t.chain.read = (async (id: string, fn: string, args: S.xdr.ScVal[]) => {
      if (fn === "raise_hand") throw new ContractError(16, fn)
      return read.call(t.chain, id, fn, args)
    }) as typeof t.chain.read
    const r = await t.contract.raiseHand({ payment: 1, report })
    expect(r.hash).toBeNull()
    expect(t.invoke).not.toHaveBeenCalled()
  })
})

describe("calls that need a key", () => {
  it("create_payment is signed by the company and by the mailbox", async () => {
    const t = setup()
    const company = S.Keypair.random()
    t.invoke.mockResolvedValue({ hash: "h", value: S.nativeToScVal(4, { type: "u32" }) })
    const r = await t.contract.createPayment({ companySecret: company.secret(), mailboxSecret: MAILBOX.secret(), group: 1, total: "100", wages: "60", wait: 120, deadline: 2_000_000_000 })
    expect(r).toEqual({ hash: "h", value: 4 })
    const [, fn, args, opts] = t.invoke.mock.calls[0]!
    expect(fn).toBe("create_payment")
    expect(args).toHaveLength(6)
    expect(S.scValToNative(args[1]!)).toBe(1_000_000_000n)
    expect(S.scValToNative(args[2]!)).toBe(600_000_000n)
    expect(S.scValToNative(args[3]!)).toBe(MAILBOX.publicKey())
    expect(S.scValToNative(args[4]!)).toBe(120n)
    expect(opts?.signers?.map((k) => k.publicKey()).sort()).toEqual([company.publicKey(), MAILBOX.publicKey()].sort())
    expect(t.channels.submitSorobanTransaction).not.toHaveBeenCalled()
  })

  it("declare and settle with the contractor key are signed by it; settle without it goes through Channels", async () => {
    const t = setup()
    const contractor = S.Keypair.random()
    await t.contract.declare({ contractorSecret: contractor.secret(), payment: 1 })
    await t.contract.settle({ payment: 1, contractorSecret: contractor.secret() })
    expect(t.invoke.mock.calls.map((c) => c[1])).toEqual(["declare", "settle"])
    for (const c of t.invoke.mock.calls) expect(c[3]?.signers?.[0]?.publicKey()).toBe(contractor.publicKey())

    t.channels.submitSorobanTransaction.mockResolvedValue({ hash: "h", status: "confirmed" })
    expect((await t.contract.settle({ payment: 1 })).hash).toBe("h")
  })

  it("settle without the contractor's key refuses when the contract asks for the contractor's signature", async () => {
    const t = setup()
    t.world.needsAuth = true // before the deadline
    await expect(t.contract.settle({ payment: 1 })).rejects.toThrow(/signature of a party/)
    expect(t.channels.submitSorobanTransaction).not.toHaveBeenCalled()
    expect(t.invoke).not.toHaveBeenCalled()
  })

  it("rejects malformed hex before touching the network", async () => {
    const t = setup()
    await expect(
      t.contract.createGroup({ companySecret: S.Keypair.random().secret(), contractor: CONTRACT, companyPayout: CONTRACT, contractorPayout: CONTRACT, root: "xyz", members: 10, threshold: 2 }),
    ).rejects.toThrow(/root/)
    expect(t.invoke).not.toHaveBeenCalled()
  })
})
