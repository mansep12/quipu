export interface PaymentsConfig {
  rpcUrl: string
  horizonUrl: string
  networkPassphrase: string
  contractId: string
  usdcIssuer: string
  channelsUrl: string
  channelsApiKey: string
  fystack: { apiKey: string; apiSecret: string; workspaceId: string }
  funderSecret: string
}

export interface TxResult<T> {
  /** null only when the transaction landed but the hash could not be recovered */
  hash: string | null
  value: T
}

/** A verified webhook delivery. */
export interface FystackEvent {
  /** Unique per underlying event: store it and skip repeats */
  key: string
  /** For example `withdrawal.confirmed` or `deposit.confirmed` */
  type: string
  resourceId: string
  walletId?: string
  /** Deposit: to_address. Withdrawal: recipient_address */
  to?: string
  amount?: string
  txHash?: string
  withdrawalId?: string
  payload: Record<string, unknown>
}

export const STATUSES = ["Created", "Funded", "Waiting", "Frozen", "Paid", "Settled", "Refunded"] as const
export type PaymentStatus = (typeof STATUSES)[number]

export interface GroupView {
  company: string
  contractor: string
  token: string
  companyPayout: string
  contractorPayout: string
  root: string
  members: number
  threshold: number
  approved: boolean
}

export interface PaymentView {
  group: number
  total: string
  wages: string
  mailbox: string
  wait: number
  deadline: number
  round: number
  reports: number
  waitEnds: number
  status: PaymentStatus
}

export interface ReportInput {
  proof: { a: string; b: string; c: string }
  code: string
}
