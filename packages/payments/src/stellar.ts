import * as S from "@stellar/stellar-sdk"
import type { Chain } from "./chain.ts"
import { fromStroops, normalizeAmount, toStroops } from "./amounts.ts"
import { StellarError } from "./errors.ts"
import { addr, i128Raw, struct, u32 } from "./encode.ts"

/** What the mailbox lets the contract pull. The key is disabled afterwards, so it cannot be raised. */
export const ALLOWANCE_STROOPS = 10n ** 18n
/** About six months, as in the prototype. Payments last at most 90 days. */
const ALLOWANCE_LEDGERS = 3_000_000
/** lockMailbox refuses an allowance that ends sooner than this (about 90 days at 5 s per ledger). */
const MIN_ALLOWANCE_LEFT = 1_555_200
const NUDGE_AMOUNT = "0.01"
/**
 * 1.5 of reserve, the fees until the payment exists, and a margin. What is left stays locked.
 * The first contract call of a day also renews the contract's code for one more day, and that
 * alone cost 1.9 XLM on testnet in December 2026: with 4 XLM the network refused that call.
 */
const MAILBOX_XLM = "10"

export function txUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`
}

export function createStellar(chain: Chain) {
  const { cfg, usdc } = chain

  async function allowanceLedgers(owner: string): Promise<{ amount: bigint; liveUntil: number }> {
    const amount = BigInt(S.scValToNative(await chain.read(chain.sac, "allowance", [addr(owner), addr(cfg.contractId)])) as bigint)
    const key = S.xdr.LedgerKey.contractData(
      new S.xdr.LedgerKeyContractData({
        contract: new S.Address(chain.sac).toScAddress(),
        key: S.xdr.ScVal.scvVec([S.xdr.ScVal.scvSymbol("Allowance"), struct({ from: addr(owner), spender: addr(cfg.contractId) })]),
        durability: S.xdr.ContractDataDurability.temporary,
      }),
    )
    const found = await chain.rpc.getLedgerEntries(key)
    return { amount, liveUntil: found.entries[0]?.liveUntilLedgerSeq ?? 0 }
  }

  /** Everything lockMailbox needs to see on the network. Returns what is wrong, empty when fine. */
  async function mailboxProblems(address: string): Promise<{ problems: string[]; keyDisabled: boolean }> {
    const problems: string[] = []
    const acct = await chain.horizonAccount(address)

    const line = acct.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)
    if (!line) problems.push("no USDC trustline")
    else if (line.is_authorized === false) problems.push("USDC trustline not authorized")

    const { amount, liveUntil } = await allowanceLedgers(address)
    const now = (await chain.rpc.getLatestLedger()).sequence
    if (amount < ALLOWANCE_STROOPS) problems.push("allowance to the contract is missing or too small")
    else if (liveUntil < now + MIN_ALLOWANCE_LEFT) problems.push("allowance to the contract ends too soon")

    const minThreshold = Math.min(acct.thresholds.low_threshold, acct.thresholds.med_threshold, acct.thresholds.high_threshold)
    const maxWeight = Math.max(0, ...acct.signers.map((s) => s.weight))
    const keyDisabled = minThreshold >= 1 && maxWeight < minThreshold
    return { problems, keyDisabled }
  }

  async function funderUsdc(): Promise<string> {
    const acct = await chain.horizonAccount(chain.funder.publicKey())
    const line = acct.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)
    return line ? normalizeAmount(line.balance) : "0"
  }

  return {
    /** New account with the USDC trustline and an allowance to the contract. The key still works. */
    async createMailbox(): Promise<{ address: string; secret: string }> {
      const mailbox = S.Keypair.random()
      // One transaction: the funder creates the account and the mailbox adds the trustline.
      await chain.sendClassic("createMailbox", chain.funder, [
        S.Operation.createAccount({ destination: mailbox.publicKey(), startingBalance: MAILBOX_XLM }),
        S.Operation.changeTrust({ asset: usdc, source: mailbox.publicKey() }),
      ], [mailbox])

      const ledger = (await chain.rpc.getLatestLedger()).sequence
      await chain.invoke(chain.sac, "approve", [addr(mailbox.publicKey()), addr(cfg.contractId), i128Raw(ALLOWANCE_STROOPS), u32(ledger + ALLOWANCE_LEDGERS)], {
        source: mailbox,
      })
      return { address: mailbox.publicKey(), secret: mailbox.secret() }
    },

    /**
     * Disables the mailbox key, then reads trustline, allowance and signer weights from the
     * network. Throws unless all of them are right.
     */
    async lockMailbox(secret: string): Promise<void> {
      const mailbox = S.Keypair.fromSecret(secret)
      const address = mailbox.publicKey()

      const before = await mailboxProblems(address)
      if (before.problems.length) throw new StellarError(`mailbox not ready: ${before.problems.join("; ")}`)

      if (!before.keyDisabled) {
        await chain.sendClassic("lockMailbox", mailbox, [
          S.Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }),
        ])
      }

      const after = await mailboxProblems(address)
      const problems = after.keyDisabled ? after.problems : [...after.problems, "the key is still active"]
      if (problems.length) throw new StellarError(`mailbox not safe: ${problems.join("; ")}`)
    },

    /** Classic payment of 0.01 USDC so Fystack reads the real balance of an address that received USDC from a contract. */
    nudge(address: string): Promise<string> {
      return chain.sendClassic("nudge", chain.funder, [S.Operation.payment({ destination: address, asset: usdc, amount: NUDGE_AMOUNT })])
    },

    /** Testnet only: swaps XLM from the funder for USDC on the order book. Opens the trustline if needed. */
    async acquireUsdc(amount: string): Promise<{ hash: string; balance: string }> {
      const stroops = toStroops(amount)
      const hash = await chain.sendClassic("acquireUsdc", chain.funder, [
        S.Operation.changeTrust({ asset: usdc }),
        S.Operation.pathPaymentStrictReceive({
          sendAsset: S.Asset.native(),
          sendMax: fromStroops(stroops * 20n),
          destination: chain.funder.publicKey(),
          destAsset: usdc,
          destAmount: amount,
          path: [],
        }),
      ])
      return { hash, balance: await funderUsdc() }
    },

    funderUsdc,
  }
}
