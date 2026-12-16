import * as S from "@stellar/stellar-sdk"
import { describe, expect, it } from "vitest"
import { createChain, type Rpc } from "../src/chain.ts"
import { StellarError } from "../src/errors.ts"
import { ALLOWANCE_STROOPS, createStellar, txUrl } from "../src/stellar.ts"
import { CONTRACT, ISSUER, fakeRpc, jsonResponse, noSleep, successSim, testConfig } from "./helpers.ts"

const mailbox = S.Keypair.random()
const usdcLine = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: ISSUER, balance: "0.0000000", is_authorized: true }
const live = (extra = {}) => ({
  signers: [{ key: mailbox.publicKey(), weight: 1 }],
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  balances: [{ asset_type: "native", balance: "2" }, usdcLine],
  ...extra,
})
const locked = (extra = {}) => live({ signers: [{ key: mailbox.publicKey(), weight: 0 }], thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 }, ...extra })

function setup(opts: { account: () => unknown; allowance?: bigint; liveUntil?: number; onSend?: () => void }) {
  const rpc = fakeRpc({
    simulateTransaction: async () => successSim(S.nativeToScVal(opts.allowance ?? ALLOWANCE_STROOPS, { type: "i128" })),
    getLedgerEntries: async () => ({ entries: [{ liveUntilLedgerSeq: opts.liveUntil ?? 1000 + 3_000_000 }] }),
    sendTransaction: async () => {
      opts.onSend?.()
      return { status: "PENDING" }
    },
  })
  const fetchFake = (async () => jsonResponse(opts.account())) as unknown as typeof fetch
  const chain = createChain(testConfig(), { rpc: rpc as unknown as Rpc, sleep: noSleep, fetch: fetchFake })
  return { rpc, stellar: createStellar(chain), chain }
}
const sentTxs = (rpc: ReturnType<typeof fakeRpc>) => (rpc.sendTransaction.mock.calls as unknown[][]).map((c) => c[0] as S.Transaction)

describe("lockMailbox", () => {
  it("does nothing to an account that is already locked and right", async () => {
    const { rpc, stellar } = setup({ account: () => locked() })
    await stellar.lockMailbox(mailbox.secret())
    expect(rpc.sendTransaction).not.toHaveBeenCalled()
  })

  it("disables the key with weights and thresholds, then checks again on the network", async () => {
    let state = live()
    const { rpc, stellar } = setup({ account: () => state, onSend: () => void (state = locked()) })
    await stellar.lockMailbox(mailbox.secret())
    const [tx] = sentTxs(rpc)
    expect(sentTxs(rpc)).toHaveLength(1)
    expect(tx!.source).toBe(mailbox.publicKey())
    expect(tx!.operations[0]).toMatchObject({ type: "setOptions", masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 })
  })

  it("throws, and does not disable the key, when the trustline is missing", async () => {
    const { rpc, stellar } = setup({ account: () => live({ balances: [{ asset_type: "native", balance: "2" }] }) })
    await expect(stellar.lockMailbox(mailbox.secret())).rejects.toThrow(/no USDC trustline/)
    expect(rpc.sendTransaction).not.toHaveBeenCalled()
  })

  it("throws for a trustline to another issuer or not authorized", async () => {
    const other = { ...usdcLine, asset_issuer: S.Keypair.random().publicKey() }
    await expect(setup({ account: () => live({ balances: [other] }) }).stellar.lockMailbox(mailbox.secret())).rejects.toThrow(/trustline/)
    const unauthorized = { ...usdcLine, is_authorized: false }
    await expect(setup({ account: () => live({ balances: [unauthorized] }) }).stellar.lockMailbox(mailbox.secret())).rejects.toThrow(/not authorized/)
  })

  it("throws when the allowance is missing, small or about to expire", async () => {
    for (const o of [{ allowance: 0n }, { allowance: ALLOWANCE_STROOPS - 1n }, { liveUntil: 1000 + 1_000_000 }]) {
      const { rpc, stellar } = setup({ account: () => live(), ...o })
      await expect(stellar.lockMailbox(mailbox.secret())).rejects.toThrow(/allowance/)
      expect(rpc.sendTransaction).not.toHaveBeenCalled()
    }
  })

  it("throws when, after locking, the key is still able to sign", async () => {
    const stillOpen = live({ signers: [{ key: mailbox.publicKey(), weight: 0 }, { key: S.Keypair.random().publicKey(), weight: 1 }], thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 } })
    const { stellar } = setup({ account: () => stillOpen })
    await expect(stellar.lockMailbox(mailbox.secret())).rejects.toThrow(/key is still active/)
  })

  it("treats weight 0 with thresholds 0 as not locked", async () => {
    const weak = live({ signers: [{ key: mailbox.publicKey(), weight: 0 }] })
    const { stellar } = setup({ account: () => weak })
    await expect(stellar.lockMailbox(mailbox.secret())).rejects.toBeInstanceOf(StellarError)
  })
})

describe("createMailbox", () => {
  it("creates the account with its trustline in one transaction, then gives the contract an allowance", async () => {
    const { rpc, stellar, chain } = setup({ account: () => live() })
    const box = await stellar.createMailbox()
    const [create, approve] = sentTxs(rpc)
    expect(create!.source).toBe(chain.funder.publicKey())
    expect(create!.operations.map((o) => o.type)).toEqual(["createAccount", "changeTrust"])
    expect(create!.signatures).toHaveLength(2)
    expect(create!.operations[0]).toMatchObject({ destination: box.address })
    expect(approve!.source).toBe(box.address)
    const op = approve!.operations[0] as S.Operation.InvokeHostFunction
    expect(op.type).toBe("invokeHostFunction")
    expect(S.Keypair.fromSecret(box.secret).publicKey()).toBe(box.address)
    expect(JSON.stringify(op.func, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toContain("approve")
  })
})

describe("nudge", () => {
  it("pays 0.01 USDC from the funder", async () => {
    const { rpc, stellar, chain } = setup({ account: () => live() })
    const dest = S.Keypair.random().publicKey()
    const hash = await stellar.nudge(dest)
    const [tx] = sentTxs(rpc)
    expect(hash).toBe(Buffer.from(tx!.hash()).toString("hex"))
    expect(tx!.source).toBe(chain.funder.publicKey())
    expect(tx!.operations[0]).toMatchObject({ type: "payment", destination: dest, amount: "0.0100000" })
    expect((tx!.operations[0] as S.Operation.Payment).asset.getCode()).toBe("USDC")
  })
})

describe("txUrl", () => {
  it("points at the testnet explorer", () => {
    expect(txUrl("abc")).toBe("https://stellar.expert/explorer/testnet/tx/abc")
    expect(CONTRACT).toBeTruthy()
  })
})
