import { createPublicKey, verify } from "node:crypto"
import { WebhookError } from "./errors.ts"
import type { FystackEvent } from "./types.ts"

/** Sorts object keys recursively, as Fystack does before signing. */
export function canonicalize(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]))
        : v
  return JSON.stringify(sort(value))
}

// Go's encoder escapes these; the signer may be written in Go.
const GO_ESCAPED = new RegExp("[<>&\\u2028\\u2029]", "g")
const goEscaped = (s: string) => s.replace(GO_ESCAPED, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex")

function header(headers: Record<string, string>, name: string): string | undefined {
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name)
  return k ? headers[k] : undefined
}

/**
 * Checks the Ed25519 signature over the canonical JSON of the body (or the raw bytes) (node:crypto compares
 * in constant time) and returns the event. The scheme has no timestamp, so repeated
 * deliveries are caught with `event.key`, not here.
 */
export function verifyWebhookEvent(rawBody: string, headers: Record<string, string>, publicKeyHex: string): FystackEvent {
  const signature = header(headers, "x-webhook-signature")
  if (!signature || !/^[0-9a-f]{128}$/i.test(signature)) throw new WebhookError("missing or malformed signature")
  if (!/^[0-9a-f]{64}$/i.test(publicKeyHex)) throw new WebhookError("malformed webhook public key")

  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(rawBody)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error()
    body = parsed as Record<string, unknown>
  } catch {
    throw new WebhookError("body is not a JSON object")
  }

  const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, "hex")]), format: "der", type: "spki" })
  const canonical = canonicalize(body)
  const sig = Buffer.from(signature, "hex")
  const ok = [rawBody, canonical, goEscaped(canonical)].some((m) => verify(null, Buffer.from(m), key, sig))
  if (!ok) throw new WebhookError("bad signature")

  const type = body.event
  if (typeof type !== "string") throw new WebhookError("event type missing")
  const announced = header(headers, "x-webhook-event")
  if (announced !== undefined && announced !== type) throw new WebhookError("event header does not match the body")
  return toEvent(type, body)
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined)

function toEvent(type: string, body: Record<string, unknown>): FystackEvent {
  const payload = (body.payload && typeof body.payload === "object" ? body.payload : {}) as Record<string, unknown>
  const resourceId = str(body.resource_id)
  if (!resourceId) throw new WebhookError("resource_id missing")
  const tx = (payload.transaction && typeof payload.transaction === "object" ? payload.transaction : {}) as Record<string, unknown>

  let key: string
  if (type.startsWith("deposit.")) {
    const idem = str(payload.idempotency_key)
    if (!idem) throw new WebhookError("deposit without idempotency_key")
    key = `${type}:${idem}`
  } else {
    key = `${type}:${str(payload.id) ?? resourceId}`
  }

  const isWithdrawal = type.startsWith("withdrawal.")
  return {
    key,
    type,
    resourceId,
    walletId: str(payload.wallet_id),
    to: str(isWithdrawal ? payload.recipient_address : payload.to_address),
    amount: str(payload.amount),
    txHash: str(payload.tx_hash) ?? str(tx.tx_hash) ?? str(tx.hash),
    withdrawalId: isWithdrawal ? str(payload.id) : undefined,
    payload,
  }
}
