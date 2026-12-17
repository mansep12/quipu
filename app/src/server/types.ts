import type { Payments } from "@levanta/payments"
import type { Identity, Report } from "@levanta/alarm"
import type { Database } from "../db/client"
import type { ServerConfig } from "./config"

type Contract = Payments["contract"]

/** What the server uses of @levanta/payments. Tests give a fake with the same shape. */
export type PaymentsLike = Pick<Payments, "createMailbox" | "lockMailbox" | "nudge" | "acquireUsdc" | "funderUsdc" | "requestWithdrawal" | "withdrawalStatus" | "verifyWebhook" | "walletAddress" | "txUrl"> & {
  contract: Pick<Contract, "getGroup" | "getPayment" | "topic" | "createGroup" | "approveGroup" | "createPayment" | "declare" | "collect" | "raiseHand" | "release" | "settle" | "refund" | "owed" | "claim">
}

/** Plain Stellar payments the payments package does not have. */
export interface ClassicLike {
  /** USDC held by an account, "0" when it has no trustline. */
  usdcBalance(address: string): Promise<string>
  /** Sends USDC, signing with `fromSecret`. Returns the transaction hash. */
  sendUsdc(p: { fromSecret: string; to: string; amount: string; memo: string }): Promise<string>
  /** Transaction hashes of the contract's events with this name (`hand_raised`, `frozen`, ...) for a payment, oldest first. */
  eventTxs(name: string, payment: number): Promise<string[]>
  /** Hash of a successful transaction with this text memo that touches the account, if any. */
  findByMemo(address: string, memo: string): Promise<string | null>
  /** Everything a `raise_hand` transaction says about its sender. Null when it cannot be read now. */
  readReport(hash: string): Promise<{ sender: string; feePayer: string; code: string } | null>
}

export interface ProofsLike {
  newIdentity(): Identity
  groupRoot(commitments: string[]): string
  makeReport(input: { secret: string; commitments: string[]; topic: string }): Promise<Report>
  checkReport(input: { report: Report; root: string; topic: string }): Promise<boolean>
}

export interface Deps {
  database: Database
  cfg: ServerConfig
  payments: PaymentsLike
  classic: ClassicLike
  proofs: ProofsLike
  now: () => number
  sleep: (ms: number) => Promise<void>
}
