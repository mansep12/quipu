import * as S from "@stellar/stellar-sdk"
import { StellarError, UnknownOutcomeError, normalizeAmount } from "@levanta/payments"
import type { ServerConfig } from "./config"
import type { ClassicLike } from "./types"

const POLL_EVERY_MS = 2000
const POLL_ATTEMPTS = 25

interface Account {
  balances: { asset_code?: string; asset_issuer?: string; balance: string }[]
}

/** The two things the payments package does not offer: a USDC payment from any key, and reading the network for one. */
export function createClassic(cfg: ServerConfig): ClassicLike {
  const rpc = new S.rpc.Server(cfg.rpcUrl)
  const usdc = new S.Asset("USDC", cfg.usdcIssuer)
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

  return {
    async usdcBalance(address) {
      const r = await fetch(`${cfg.horizonUrl}/accounts/${address}`, { cache: "no-store" })
      if (r.status === 404) return "0"
      if (!r.ok) throw new StellarError(`horizon account lookup failed (${r.status})`)
      const a = (await r.json()) as Account
      const line = a.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)
      return line ? normalizeAmount(line.balance) : "0"
    },

    async sendUsdc({ fromSecret, to, amount, memo }) {
      const from = S.Keypair.fromSecret(fromSecret)
      const account = await rpc.getAccount(from.publicKey())
      const tx = new S.TransactionBuilder(account, { fee: "100000", networkPassphrase: cfg.networkPassphrase })
        .addOperation(S.Operation.payment({ destination: to, asset: usdc, amount }))
        .addMemo(S.Memo.text(memo))
        .setTimeout(60)
        .build()
      tx.sign(from)
      const hash = Buffer.from(tx.hash()).toString("hex")
      for (let attempt = 0; ; attempt++) {
        const r = await rpc.sendTransaction(tx)
        if (r.status === "ERROR") throw new StellarError(`payment rejected by the network (${hash})`)
        if (r.status !== "TRY_AGAIN_LATER") break
        if (attempt >= 3) throw new StellarError("network busy, payment not submitted")
        await sleep(3000)
      }
      for (let i = 0; i < POLL_ATTEMPTS; i++) {
        const r = await rpc.getTransaction(hash)
        if (r.status === "SUCCESS") return hash
        if (r.status === "FAILED") throw new StellarError(`payment failed (${hash})`)
        await sleep(POLL_EVERY_MS)
      }
      throw new UnknownOutcomeError("sendUsdc", hash)
    },

    async eventTxs(name, payment) {
      try {
        const latest = (await rpc.getLatestLedger()).sequence
        const topic = [S.xdr.ScVal.scvSymbol(name).toXDR("base64"), S.nativeToScVal(payment, { type: "u32" }).toXDR("base64")]
        const r = await rpc.getEvents({ startLedger: Math.max(1, latest - 10_000), filters: [{ type: "contract", contractIds: [cfg.contractId], topics: [topic] }], limit: 200 })
        return r.events.map((e) => e.txHash)
      } catch {
        // The history keeps its row, with the contract link instead of the transaction.
        return []
      }
    },

    async findByMemo(address, memo) {
      const r = await fetch(`${cfg.horizonUrl}/accounts/${address}/transactions?order=desc&limit=100`, { cache: "no-store" })
      if (r.status === 404) return null
      if (!r.ok) throw new StellarError(`horizon transactions lookup failed (${r.status})`)
      const body = (await r.json()) as { _embedded: { records: { hash: string; memo_type: string; memo?: string; successful: boolean }[] } }
      return body._embedded.records.find((t) => t.successful && t.memo_type === "text" && t.memo === memo)?.hash ?? null
    },

    async readReport(hash) {
      try {
        const r = await fetch(`${cfg.horizonUrl}/transactions/${hash}`, { cache: "no-store" })
        if (!r.ok) return null
        const { envelope_xdr } = (await r.json()) as { envelope_xdr: string }
        const tx = S.TransactionBuilder.fromXDR(envelope_xdr, cfg.networkPassphrase)
        const inner = tx instanceof S.FeeBumpTransaction ? tx.innerTransaction : tx
        const op = inner.operations[0]
        if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") return null
        // raise_hand(payment, proof, code)
        const code = op.func.invokeContract.args[2]
        if (!code) return null
        return { sender: inner.source, feePayer: tx instanceof S.FeeBumpTransaction ? tx.feeSource : inner.source, code: Buffer.from(S.scValToNative(code) as Uint8Array).toString("hex") }
      } catch {
        return null
      }
    },
  }
}
