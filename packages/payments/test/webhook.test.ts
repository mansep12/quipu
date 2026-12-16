import { generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it } from "vitest"
import { WebhookError } from "../src/errors.ts"
import { canonicalize, verifyWebhookEvent } from "../src/webhook.ts"

const { privateKey, publicKey } = generateKeyPairSync("ed25519")
const PUBLIC_HEX = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex")
const signHex = (message: string) => sign(null, Buffer.from(message), privateKey).toString("hex")

const withdrawal = {
  webhook_id: "73893532-8e3d-4bc7-b3f9-148c9b82b811",
  resource_id: "147d4808-2e98-4a86-9ead-c227e7e80cf6",
  url: "https://example.test/hook",
  event: "withdrawal.confirmed",
  payload: {
    id: "0de79230-a820-4bd4-b020-883d395faa87",
    amount: "100",
    status: "SUCCESS",
    recipient_address: "GAWOXNQHPTKDWLIBQOL6GQYNNNXQCOJALTXKFEU2NO7GYNHAW53UM56U",
    wallet_id: "11111111-2222-4333-8444-555555555555",
    transaction: { tx_hash: "8d87546a914c22e33d45af4c450c7af546ab80f2538134e020f5b5e0f0e1442b", status: "confirmed" },
  },
}
const deposit = {
  webhook_id: "w",
  resource_id: "c6702df0-b8ef-4a38-882d-dabf0d56127d",
  event: "deposit.confirmed",
  payload: { id: "c6702df0", idempotency_key: "a1c92e7f", amount: "5", status: "confirmed", tx_hash: "ab", to_address: "GTO", wallet_id: "wid", direction: "in" },
}

/** The body as the server would send it: its own key order, signature over the sorted form. */
function delivery(body: object, extra: Record<string, string> = {}) {
  const raw = JSON.stringify(body, null, 1)
  return { raw, headers: { "X-Webhook-Signature": signHex(canonicalize(body)), "X-Webhook-Event": (body as { event: string }).event, ...extra } }
}

describe("canonicalize", () => {
  it("sorts keys at every depth and keeps array order", () => {
    expect(canonicalize({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}')
  })
})

describe("verifyWebhookEvent", () => {
  it("accepts a good delivery whatever the key order or whitespace of the body", () => {
    const { raw, headers } = delivery(withdrawal)
    const reordered = JSON.stringify({ event: withdrawal.event, payload: withdrawal.payload, url: withdrawal.url, resource_id: withdrawal.resource_id, webhook_id: withdrawal.webhook_id })
    for (const body of [raw, reordered]) {
      const ev = verifyWebhookEvent(body, headers, PUBLIC_HEX)
      expect(ev.type).toBe("withdrawal.confirmed")
      expect(ev.withdrawalId).toBe("0de79230-a820-4bd4-b020-883d395faa87")
      expect(ev.to).toBe(withdrawal.payload.recipient_address)
      expect(ev.walletId).toBe(withdrawal.payload.wallet_id)
      expect(ev.txHash).toBe(withdrawal.payload.transaction.tx_hash)
      expect(ev.amount).toBe("100")
    }
  })

  it("rejects a changed body", () => {
    const { raw, headers } = delivery(withdrawal)
    const tampered = raw.replace('"amount": "100"', '"amount": "1000"')
    expect(tampered).not.toBe(raw)
    expect(() => verifyWebhookEvent(tampered, headers, PUBLIC_HEX)).toThrow(WebhookError)
  })

  it("rejects another key, a missing or malformed signature, and junk bodies", () => {
    const { raw, headers } = delivery(withdrawal)
    const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex")
    expect(() => verifyWebhookEvent(raw, headers, other)).toThrow(WebhookError)
    expect(() => verifyWebhookEvent(raw, {}, PUBLIC_HEX)).toThrow(WebhookError)
    expect(() => verifyWebhookEvent(raw, { "x-webhook-signature": "zz" }, PUBLIC_HEX)).toThrow(WebhookError)
    expect(() => verifyWebhookEvent("not json", headers, PUBLIC_HEX)).toThrow(WebhookError)
    expect(() => verifyWebhookEvent("[]", headers, PUBLIC_HEX)).toThrow(WebhookError)
    expect(() => verifyWebhookEvent(raw, headers, "abcd")).toThrow(WebhookError)
  })

  it("rejects an event header that disagrees with the signed body", () => {
    const { raw, headers } = delivery(withdrawal, { "X-Webhook-Event": "deposit.confirmed" })
    expect(() => verifyWebhookEvent(raw, headers, PUBLIC_HEX)).toThrow(/header/)
  })

  it("finds headers whatever their case", () => {
    const { raw, headers } = delivery(withdrawal)
    const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
    expect(verifyWebhookEvent(raw, lower, PUBLIC_HEX).type).toBe("withdrawal.confirmed")
  })

  it("accepts the Go spelling of < > & in strings", () => {
    const body = { ...withdrawal, payload: { ...withdrawal.payload, note: "a<b&c>d" } }
    const goCanonical = canonicalize(body).replace(/[<>&]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
    const headers = { "x-webhook-signature": signHex(goCanonical) }
    expect(verifyWebhookEvent(JSON.stringify(body), headers, PUBLIC_HEX).type).toBe("withdrawal.confirmed")
  })

  it("gives deposits a key from idempotency_key and withdrawals one from their own id", () => {
    const d = delivery(deposit)
    const first = verifyWebhookEvent(d.raw, d.headers, PUBLIC_HEX)
    const again = verifyWebhookEvent(d.raw, d.headers, PUBLIC_HEX)
    expect(first.key).toBe("deposit.confirmed:a1c92e7f")
    expect(again.key).toBe(first.key)
    expect(first.to).toBe("GTO")

    const w = delivery(withdrawal)
    const executed = delivery({ ...withdrawal, event: "withdrawal.executed" })
    expect(verifyWebhookEvent(w.raw, w.headers, PUBLIC_HEX).key).toBe("withdrawal.confirmed:0de79230-a820-4bd4-b020-883d395faa87")
    expect(verifyWebhookEvent(executed.raw, executed.headers, PUBLIC_HEX).key).not.toBe(first.key)
  })

  it("refuses a deposit without idempotency_key", () => {
    const body = { ...deposit, payload: { ...deposit.payload, idempotency_key: undefined } }
    const d = delivery(body)
    expect(() => verifyWebhookEvent(d.raw, d.headers, PUBLIC_HEX)).toThrow(/idempotency_key/)
  })
})
