import { createHmac } from "node:crypto"
import { Environment, FystackSDK, WalletPurpose, WalletType } from "@fystack/sdk"
import { normalizeAmount } from "./amounts.ts"
import { FystackError } from "./errors.ts"
import { createGate } from "./gate.ts"
import type { PaymentsConfig } from "./types.ts"
import { verifyWebhookEvent } from "./webhook.ts"

// Sandbox ids of the Stellar testnet assets, from pruebas/fystack.
const USDC_ASSET_ID = "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b"
const XLM_ASSET_ID = "c3f7a0b2-4d8e-4f26-8b3c-9e5d2f7a1b66"
const NETWORK_CODE = "STELLAR_TESTNET"
const API = "https://api.enterprise-sandbox.fystack.io/api/v1"
const FRIENDBOT = "https://friendbot.stellar.org"

export type FystackSdkLike = Pick<
  FystackSDK,
  "createWallet" | "getWalletCreationStatus" | "getDepositAddressByAssetId" | "requestWithdrawal" | "getWithdrawalStatus" | "getWebhookPublicKey" | "getWallets"
>

export interface FystackDeps {
  sdk: FystackSdkLike
  fetch: typeof fetch
  gate: ReturnType<typeof createGate>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

export function createFystack(cfg: PaymentsConfig, deps: Partial<FystackDeps> = {}) {
  const { apiKey, apiSecret, workspaceId } = cfg.fystack
  const sdk: FystackSdkLike =
    deps.sdk ?? new FystackSDK({ credentials: { apiKey, apiSecret }, workspaceId, environment: Environment.Sandbox })
  const fetchFn = deps.fetch ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const gate = deps.gate ?? createGate({ now, sleep })

  /** SDK calls and our own signed calls share one gate, keyed by method and path. */
  const call = <T>(method: string, path: string, fn: () => Promise<T>): Promise<T> =>
    gate(`${method} ${path}`, async () => {
      try {
        return await fn()
      } catch (e) {
        if (e instanceof FystackError) throw e
        const status = (e as { statusCode?: number }).statusCode
        throw new FystackError(`Fystack ${method} ${path} failed: ${(e as Error).message}`, status)
      }
    })

  // For what the SDK does not cover: balances and enabling an asset. Same signature as the SDK.
  async function signedRequest<T>(method: "GET" | "PUT", path: string, query = ""): Promise<T> {
    return call(method, path, async () => {
      const timestamp = String(Math.floor(now() / 1000))
      const canonical = `method=${method}&path=${new URL(API + path).pathname}&timestamp=${timestamp}&body=`
      const sign = Buffer.from(createHmac("sha256", apiSecret).update(canonical).digest("hex")).toString("base64")
      const res = await fetchFn(`${API}${path}${query}`, {
        method,
        headers: { "ACCESS-API-KEY": apiKey, "ACCESS-TIMESTAMP": timestamp, "ACCESS-SIGN": sign, "Content-Type": "application/json" },
      })
      const json = (await res.json().catch(() => null)) as { success?: boolean; message?: string; data?: T } | null
      if (!res.ok || !json || json.success === false) throw new FystackError(json?.message ?? (res.statusText || "the answer is not JSON"), res.status)
      return json.data as T
    })
  }

  async function balances(walletId: string): Promise<{ symbol: string; balance: string }[]> {
    const data = await signedRequest<{ symbol: string; balance: string }[]>("GET", `/wallets/${walletId}/balances`, `?network_code=${NETWORK_CODE}`)
    return data.map((b) => ({ symbol: b.symbol, balance: b.balance }))
  }

  async function walletAddress(walletId: string): Promise<string> {
    const r = await call("GET", `/wallets/${walletId}/deposit-address`, () => sdk.getDepositAddressByAssetId(walletId, XLM_ASSET_ID))
    return r.address
  }

  async function until(what: string, attempts: number, everyMs: number, check: () => Promise<boolean>) {
    for (let i = 0; i < attempts; i++) {
      if (await check()) return
      await sleep(everyMs)
    }
    throw new FystackError(`timed out waiting for ${what}`)
  }

  let publicKey: string | undefined

  return {
    async listWallets(): Promise<{ walletId: string; name: string }[]> {
      const wallets = await call("GET", `/workspaces/${workspaceId}/wallets`, () => sdk.getWallets())
      return wallets.map((w) => ({ walletId: w.id, name: w.name }))
    },
    balances,
    walletAddress,

    /** Creates the wallet, funds it with XLM from the testnet friendbot and enables USDC. */
    async createWallet(name: string): Promise<{ walletId: string; address: string }> {
      const created = await call("POST", "/wallets", () => sdk.createWallet({ name, walletType: WalletType.Hyper, walletPurpose: WalletPurpose.General }, false))
      const walletId = created.wallet_id
      await until("the wallet", 30, 2000, async () => {
        const s = await call("GET", `/wallets/creation-status/${walletId}`, () => sdk.getWalletCreationStatus(walletId))
        if (s.status === "error") throw new FystackError("Fystack could not create the wallet")
        return s.status === "success"
      })
      const address = await walletAddress(walletId)

      const funded = await fetchFn(`${FRIENDBOT}?addr=${address}`)
      if (!funded.ok && funded.status !== 400) throw new FystackError(`friendbot failed (${funded.status})`)
      await until("XLM in the wallet", 20, 5000, async () => Number((await balances(walletId)).find((b) => b.symbol === "XLM")?.balance ?? 0) > 0)

      await signedRequest("PUT", `/wallets/${walletId}/asset/${USDC_ASSET_ID}`)
      await until("the USDC trustline", 20, 4000, async () => {
        const r = await fetchFn(`${cfg.horizonUrl}/accounts/${address}`)
        const a = (await r.json()) as { balances?: { asset_code?: string; asset_issuer?: string }[] }
        return !!a.balances?.some((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)
      })
      return { walletId, address }
    },

    async usdcBalance(walletId: string): Promise<string> {
      const usdc = (await balances(walletId)).find((b) => b.symbol === "USDC")
      return usdc ? normalizeAmount(usdc.balance) : "0"
    },

    /** The same idempotencyKey (a UUID) never creates two withdrawals. A person still has to approve it in Fystack. */
    async requestWithdrawal(p: { walletId: string; to: string; amount: string; idempotencyKey: string }): Promise<{ id: string; status: string }> {
      const amount = normalizeAmount(p.amount)
      const r = await call("POST", `/wallets/${p.walletId}/request-withdrawal`, () =>
        sdk.requestWithdrawal(p.walletId, { assetId: USDC_ASSET_ID, amount, recipientAddress: p.to }, { idempotencyKey: p.idempotencyKey }),
      )
      // Without an id the withdrawal could never be followed.
      if (!r.withdrawal?.id || !r.withdrawal.status) throw new FystackError("Fystack answered a withdrawal request without an id or a status")
      return { id: r.withdrawal.id, status: r.withdrawal.status }
    },

    async withdrawalStatus(walletId: string, id: string): Promise<{ status: string; txHash?: string }> {
      const w = await call("GET", `/wallets/${walletId}/withdrawals/${id}`, () => sdk.getWithdrawalStatus(walletId, id))
      return { status: w.status, txHash: w.transaction?.tx_hash ?? w.transaction?.hash }
    },

    /** `rawBody` must be the exact text received. Throws WebhookError on a bad signature. */
    async verifyWebhook(rawBody: string, headers: Record<string, string>) {
      publicKey ??= (await call("GET", `/workspaces/${workspaceId}/webhook-verification-key`, () => sdk.getWebhookPublicKey(workspaceId))).public_key
      return verifyWebhookEvent(rawBody, headers, publicKey)
    },
  }
}
