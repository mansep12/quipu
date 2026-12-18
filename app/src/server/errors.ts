import { ContractError, FystackError, StellarError, UnknownOutcomeError, WebhookError, scrub } from "@levanta/payments"
import type { ApiErrorCode } from "../lib/types"

export const HTTP_STATUS: Record<ApiErrorCode, number> = {
  invalid_input: 400,
  not_found: 404,
  wrong_status: 409,
  too_late: 409,
  already_reported: 409,
  invalid_proof: 422,
  invitation_used: 409,
  list_closed: 409,
  unauthorized: 401,
  busy: 429,
  network: 502,
}

/** An error the caller may see: only the code leaves the server. */
export class ApiError extends Error {
  constructor(readonly code: ApiErrorCode) {
    super(code)
    this.name = "ApiError"
  }
}

/** Contract error name to API code. Anything not listed is our problem, not the caller's. */
const CONTRACT_TO_API: Record<string, ApiErrorCode> = {
  NotFound: "not_found",
  GroupNotApproved: "wrong_status",
  BadStatus: "wrong_status",
  NoRoundsLeft: "wrong_status",
  TooEarly: "wrong_status",
  TooLate: "too_late",
  AlreadyReported: "already_reported",
  InvalidProof: "invalid_proof",
  NotCanonical: "invalid_proof",
  InsufficientDeposit: "wrong_status",
  NothingToSweep: "wrong_status",
  NothingOwed: "wrong_status",
  BadAmounts: "invalid_input",
  BadTimes: "invalid_input",
}

/** Turns anything thrown by a route into an ApiError. Messages are dropped: they can name keys, accounts or proofs. */
export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  if (e instanceof ContractError) return new ApiError(CONTRACT_TO_API[e.codeName] ?? "network")
  if (e instanceof WebhookError) return new ApiError("unauthorized")
  if (e instanceof UnknownOutcomeError || e instanceof StellarError || e instanceof FystackError) return new ApiError("network")
  return new ApiError("network")
}

/** What may be logged about a failure: our own error texts are already scrubbed; for anything else (a database error can quote values) only its kind. */
export function logText(e: unknown): string {
  if (e instanceof ContractError || e instanceof StellarError || e instanceof FystackError || e instanceof UnknownOutcomeError) return scrub(e.message)
  return e instanceof Error ? `${e.name} ${(e as { code?: string }).code ?? ""}`.trim() : "unknown"
}
