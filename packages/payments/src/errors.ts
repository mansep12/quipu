export const CONTRACT_ERRORS = {
  1: "NotFound",
  2: "BadGroupSize",
  3: "BadThreshold",
  4: "NotCanonical",
  5: "GroupMismatch",
  6: "AlreadyApproved",
  7: "GroupNotApproved",
  8: "BadAmounts",
  9: "BadTimes",
  10: "MailboxUsed",
  11: "BadStatus",
  12: "TooEarly",
  13: "TooLate",
  14: "NoRoundsLeft",
  15: "InsufficientDeposit",
  16: "AlreadyReported",
  17: "InvalidProof",
  18: "NothingToSweep",
  20: "NothingOwed",
} as const

export type ContractErrorName = (typeof CONTRACT_ERRORS)[keyof typeof CONTRACT_ERRORS]

/** A contract call was rejected with one of the errors of docs/INTERFACES.md. */
export class ContractError extends Error {
  constructor(
    readonly code: number,
    readonly fn: string,
  ) {
    super(`${fn} failed: ${nameOf(code)} (#${code})`)
    this.name = "ContractError"
  }
  get codeName(): ContractErrorName | "Unknown" {
    return nameOf(this.code)
  }
}
function nameOf(c: number): ContractErrorName | "Unknown" {
  return (CONTRACT_ERRORS as Record<number, ContractErrorName>)[c] ?? "Unknown"
}

/** Finds `Error(Contract, #N)` in a simulation or transaction error text. */
export function parseContractError(text: string, fn: string): ContractError | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(text)
  return m ? new ContractError(Number(m[1]), fn) : undefined
}

/** The transaction was submitted but its outcome could not be read. Check `hash` before sending again. */
export class UnknownOutcomeError extends Error {
  constructor(
    readonly fn: string,
    readonly hash: string | null,
  ) {
    super(`${fn}: outcome unknown${hash ? ` (tx ${hash})` : ""}; check the transaction before sending again`)
    this.name = "UnknownOutcomeError"
  }
}

export class FystackError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = "FystackError"
  }
}

export class WebhookError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "WebhookError"
  }
}

/** Failure in a Stellar step (mailbox, payments, transactions). Never carries request bodies. */
export class StellarError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StellarError"
  }
}

/** Error text safe to keep: no long base64 blobs (XDR, proofs) and bounded length. */
export function scrub(text: string): string {
  return text.replace(/[A-Za-z0-9+/=]{60,}/g, "[blob]").slice(0, 300)
}
