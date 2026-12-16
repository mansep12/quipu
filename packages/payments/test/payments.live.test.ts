// Real network checks. Skipped unless LIVE=1. Reads ../../.env.local and never prints it.
import { readFileSync } from "node:fs"
import * as S from "@stellar/stellar-sdk"
import { beforeAll, describe, expect, it } from "vitest"
import { configFromEnv, createPayments, type Payments } from "../src/index.ts"

const LIVE = process.env.LIVE === "1"

/** Any contract address works as the mailbox's spender here; the real one is only known after deploying. */
const FALLBACK_CONTRACT = "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR"

function loadEnv(): Record<string, string> {
  const text = readFileSync(new URL("../../../.env.local", import.meta.url), "utf8")
  const env: Record<string, string> = {}
  for (const line of text.split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line)
    if (m) env[m[1]!] = m[2]!.trim()
  }
  return env
}

describe.skipIf(!LIVE)("live: Fystack Sandbox, Stellar testnet", () => {
  let pay: Payments
  let rpc: S.rpc.Server
  let horizon: string
  const wallets: Record<string, { walletId: string; address: string }> = {}

  beforeAll(async () => {
    const env = loadEnv()
    const cfg = configFromEnv({ ...env, CONTRACT_ID: env.CONTRACT_ID || FALLBACK_CONTRACT })
    pay = createPayments(cfg)
    rpc = new S.rpc.Server(cfg.rpcUrl)
    horizon = cfg.horizonUrl
  })

  it("lists the two existing wallets and gives their Stellar addresses", async () => {
    const list = await pay.listWallets()
    for (const name of ["prueba-empresa", "prueba-contratista"]) {
      const w = list.find((x) => x.name === name)
      expect(w, name).toBeDefined()
      const address = await pay.walletAddress(w!.walletId)
      expect(S.StrKey.isValidEd25519PublicKey(address)).toBe(true)
      wallets[name] = { walletId: w!.walletId, address }
    }
  }, 60_000)

  it("reads balances: XLM and USDC as clean amount strings", async () => {
    for (const w of Object.values(wallets)) {
      const all = await pay.balances(w.walletId)
      expect(all.map((b) => b.symbol)).toContain("XLM")
      expect(Number(all.find((b) => b.symbol === "XLM")!.balance)).toBeGreaterThan(0)
      expect(await pay.usdcBalance(w.walletId)).toMatch(/^\d+(\.\d{1,7})?$/)
    }
  }, 60_000)

  it("acquires USDC for the funder from the testnet order book", async () => {
    const before = Number(await pay.funderUsdc())
    const r = await pay.acquireUsdc("2")
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(Number(r.balance)).toBeGreaterThanOrEqual(before + 2 - 1e-6)
  }, 120_000)

  it("creates a mailbox, locks it, and the network refuses its key afterwards", async () => {
    const box = await pay.createMailbox()
    expect(S.StrKey.isValidEd25519PublicKey(box.address)).toBe(true)

    await pay.lockMailbox(box.secret)
    await pay.lockMailbox(box.secret) // checking an already locked mailbox changes nothing

    const acct = (await (await fetch(`${horizon}/accounts/${box.address}`)).json()) as { signers: { weight: number }[]; thresholds: Record<string, number> }
    expect(acct.signers.every((s) => s.weight === 0)).toBe(true)
    expect(acct.thresholds.low_threshold).toBeGreaterThanOrEqual(1)

    // anybody holding the old key still cannot move anything
    const key = S.Keypair.fromSecret(box.secret)
    const tx = new S.TransactionBuilder(await rpc.getAccount(box.address), { fee: "100", networkPassphrase: S.Networks.TESTNET })
      .addOperation(S.Operation.payment({ destination: wallets["prueba-empresa"]!.address, asset: S.Asset.native(), amount: "1" }))
      .setTimeout(60)
      .build()
    tx.sign(key)
    const sent = await rpc.sendTransaction(tx)
    expect(sent.status).toBe("ERROR")
  }, 180_000)

  it("nudges a wallet with a classic 0.01 USDC payment", async () => {
    const hash = await pay.nudge(wallets["prueba-contratista"]!.address)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect((await rpc.getTransaction(hash)).status).toBe("SUCCESS")
    expect(pay.txUrl(hash)).toContain(hash)
  }, 120_000)
})
