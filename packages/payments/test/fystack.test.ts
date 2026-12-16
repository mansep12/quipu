import { createHmac, generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { FystackError, WebhookError } from "../src/errors.ts"
import { createFystack, type FystackSdkLike } from "../src/fystack.ts"
import { canonicalize } from "../src/webhook.ts"
import { ISSUER, jsonResponse, testConfig } from "./helpers.ts"

const WALLET = "11111111-2222-4333-8444-555555555555"
const USDC_ID = "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b"

function clock() {
  let t = 1_800_000_000_500
  return { now: () => t, sleep: async (ms: number) => void (t += ms), read: () => t }
}

function setup(fetchImpl: (url: string, init?: RequestInit) => Response | Promise<Response> = () => jsonResponse({ success: true, data: [] }), sdk: Partial<Record<keyof FystackSdkLike, unknown>> = {}) {
  const c = clock()
  const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => fetchImpl(String(url), init))
  const fake = Object.fromEntries(Object.entries(sdk).map(([k, v]) => [k, typeof v === "function" ? vi.fn(v as never) : v])) as unknown as FystackSdkLike
  const fystack = createFystack(testConfig(), { sdk: fake, fetch: fetchFake as unknown as typeof fetch, now: c.now, sleep: c.sleep })
  return { fystack, fetchFake, clock: c, sdk: fake }
}

describe("signed requests", () => {
  it("sign method, full path, second-resolution timestamp and empty body, like the SDK", async () => {
    const { fystack, fetchFake } = setup(() => jsonResponse({ success: true, data: [{ symbol: "USDC", balance: "100.0000000" }] }))
    await fystack.balances(WALLET)
    const [url, init] = fetchFake.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe(`https://api.enterprise-sandbox.fystack.io/api/v1/wallets/${WALLET}/balances?network_code=STELLAR_TESTNET`)
    const h = init.headers as Record<string, string>
    expect(h["ACCESS-API-KEY"]).toBe("key")
    expect(h["ACCESS-TIMESTAMP"]).toBe("1800000000")
    const hex = createHmac("sha256", "secret").update(`method=GET&path=/api/v1/wallets/${WALLET}/balances&timestamp=1800000000&body=`).digest("hex")
    expect(h["ACCESS-SIGN"]).toBe(Buffer.from(hex).toString("base64"))
  })

  it("never send two requests to the same path in the same second", async () => {
    const seen: string[] = []
    const { fystack } = setup((_u, init) => {
      seen.push((init!.headers as Record<string, string>)["ACCESS-TIMESTAMP"]!)
      return jsonResponse({ success: true, data: [] })
    })
    await Promise.all([fystack.balances(WALLET), fystack.balances(WALLET), fystack.balances(WALLET)])
    expect(new Set(seen).size).toBe(3)
  })

  it("turn an API error into a FystackError with the status", async () => {
    const { fystack } = setup(() => jsonResponse({ success: false, message: "wallet not found" }, 404))
    const err = await fystack.balances(WALLET).catch((e) => e)
    expect(err).toBeInstanceOf(FystackError)
    expect(err.status).toBe(404)
    expect(err.message).toContain("wallet not found")
    expect(err.message).not.toContain("secret")
  })
})

describe("balances", () => {
  it("returns the USDC balance as a clean string, or 0 without a USDC line", async () => {
    const a = setup(() => jsonResponse({ success: true, data: [{ symbol: "XLM", balance: "10000" }, { symbol: "USDC", balance: "100.5000000" }] }))
    expect(await a.fystack.usdcBalance(WALLET)).toBe("100.5")
    const b = setup(() => jsonResponse({ success: true, data: [{ symbol: "XLM", balance: "10000" }] }))
    expect(await b.fystack.usdcBalance(WALLET)).toBe("0")
  })
})

describe("withdrawals", () => {
  it("request USDC with the idempotency key and report id and status", async () => {
    const requestWithdrawal = async () => ({ auto_approved: false, withdrawal: { id: "w-1", status: "PENDING_APPROVAL" } })
    const { fystack, sdk } = setup(undefined, { requestWithdrawal })
    const key = "c14f220f-e6db-4595-b373-4b3998a5fbb6"
    const r = await fystack.requestWithdrawal({ walletId: WALLET, to: "GBOX", amount: "100.0", idempotencyKey: key })
    expect(r).toEqual({ id: "w-1", status: "PENDING_APPROVAL" })
    expect(sdk.requestWithdrawal).toHaveBeenCalledWith(WALLET, { assetId: USDC_ID, amount: "100", recipientAddress: "GBOX" }, { idempotencyKey: key })
  })

  it("reject an amount that is not an amount before calling Fystack", async () => {
    const { fystack, sdk } = setup(undefined, { requestWithdrawal: async () => ({}) })
    await expect(fystack.requestWithdrawal({ walletId: WALLET, to: "G", amount: "1e3", idempotencyKey: "k" })).rejects.toThrow(RangeError)
    expect(sdk.requestWithdrawal).not.toHaveBeenCalled()
  })

  it("read the status and the transaction hash", async () => {
    const getWithdrawalStatus = async () => ({ status: "SUCCESS", transaction: { tx_hash: "abc" } })
    const { fystack } = setup(undefined, { getWithdrawalStatus })
    expect(await fystack.withdrawalStatus(WALLET, "w-1")).toEqual({ status: "SUCCESS", txHash: "abc" })
    const pending = setup(undefined, { getWithdrawalStatus: async () => ({ status: "PENDING_APPROVAL" }) })
    expect(await pending.fystack.withdrawalStatus(WALLET, "w-1")).toEqual({ status: "PENDING_APPROVAL", txHash: undefined })
  })
})

describe("verifyWebhook", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const publicHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex")
  const body = { webhook_id: "w", resource_id: "r", event: "withdrawal.confirmed", payload: { id: "x", recipient_address: "GBOX", amount: "100" } }
  const raw = JSON.stringify(body)
  const headers = { "x-webhook-signature": sign(null, Buffer.from(canonicalize(body)), privateKey).toString("hex") }

  it("fetches the public key once and verifies every delivery with it", async () => {
    const getWebhookPublicKey = async () => ({ public_key: publicHex })
    const { fystack, sdk } = setup(undefined, { getWebhookPublicKey })
    expect((await fystack.verifyWebhook(raw, headers)).to).toBe("GBOX")
    expect((await fystack.verifyWebhook(raw, headers)).type).toBe("withdrawal.confirmed")
    expect(sdk.getWebhookPublicKey).toHaveBeenCalledTimes(1)
    await expect(fystack.verifyWebhook(raw.replace("100", "999"), headers)).rejects.toBeInstanceOf(WebhookError)
  })
})

describe("createWallet", () => {
  it("creates, funds with friendbot, waits for XLM, enables USDC and waits for the trustline", async () => {
    const calls: string[] = []
    let xlmSeen = 0
    let trustlineAfterPut = false
    const address = "GWALLETADDRESS"
    const { fystack, sdk } = setup(
      (url, init) => {
        calls.push(`${init?.method ?? "GET"} ${url.replace(/^https:\/\/[^/]+/, "")}`)
        if (url.includes("friendbot")) return jsonResponse({ hash: "h" })
        if (url.includes("/balances")) return jsonResponse({ success: true, data: [{ symbol: "XLM", balance: ++xlmSeen > 1 ? "10000" : "0" }] })
        if (init?.method === "PUT") {
          trustlineAfterPut = true
          return jsonResponse({ success: true })
        }
        return jsonResponse({ balances: trustlineAfterPut ? [{ asset_code: "USDC", asset_issuer: ISSUER }] : [] })
      },
      {
        createWallet: async () => ({ wallet_id: WALLET, status: "pending" }),
        getWalletCreationStatus: (() => {
          let n = 0
          return async () => ({ wallet_id: WALLET, status: ++n > 1 ? "success" : "pending" })
        })(),
        getDepositAddressByAssetId: async () => ({ address }),
      },
    )
    const r = await fystack.createWallet("empresa")
    expect(r).toEqual({ walletId: WALLET, address })
    expect(sdk.createWallet).toHaveBeenCalledWith({ name: "empresa", walletType: "standard", walletPurpose: "general" }, false)
    const order = calls.map((c) => (c.includes("friendbot") ? "friendbot" : c.includes("/balances") ? "balances" : c.startsWith("PUT") ? "put" : "horizon"))
    expect(order.indexOf("friendbot")).toBeLessThan(order.indexOf("put"))
    expect(order.indexOf("put")).toBeGreaterThan(order.lastIndexOf("balances") - 1)
    expect(calls.some((c) => c === `PUT /api/v1/wallets/${WALLET}/asset/${USDC_ID}`)).toBe(true)
    expect(order.at(-1)).toBe("horizon")
  })

  it("gives up with an error when Fystack reports the wallet failed", async () => {
    const { fystack } = setup(undefined, {
      createWallet: async () => ({ wallet_id: WALLET, status: "pending" }),
      getWalletCreationStatus: async () => ({ wallet_id: WALLET, status: "error" }),
    })
    await expect(fystack.createWallet("x")).rejects.toThrow(/could not create/)
  })
})
