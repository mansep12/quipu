import { ChannelsClient } from "@openzeppelin/relayer-plugin-channels"
import { createChain, type ChainDeps } from "./chain.ts"
import { createContract, type ChannelsLike } from "./contract.ts"
import { createFystack, type FystackDeps } from "./fystack.ts"
import { createStellar, txUrl } from "./stellar.ts"
import type { PaymentsConfig } from "./types.ts"

export * from "./amounts.ts"
export * from "./errors.ts"
export * from "./types.ts"
export { verifyWebhookEvent } from "./webhook.ts"
export { verifyingKeyScVal, type VerifyingKeyJson } from "./encode.ts"
export { createGate } from "./gate.ts"
export { txUrl, ALLOWANCE_STROOPS } from "./stellar.ts"

export interface PaymentsDeps {
  chain?: Partial<ChainDeps>
  channels?: ChannelsLike
  fystack?: Partial<FystackDeps>
}

/** Circle's testnet USDC, the one Fystack Sandbox lists. */
const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  channelsUrl: "https://channels.openzeppelin.com/testnet",
}

/** Builds the configuration from the variables in .env.example. Throws naming the missing ones. */
export function configFromEnv(env: Record<string, string | undefined> = process.env): PaymentsConfig {
  const need = (k: string) => {
    const v = env[k]
    if (!v) throw new Error(`missing environment variable ${k}`)
    return v
  }
  return {
    ...TESTNET,
    contractId: need("CONTRACT_ID"),
    channelsApiKey: need("CHANNELS_API_KEY"),
    fystack: { apiKey: need("FYSTACK_API_KEY"), apiSecret: need("FYSTACK_API_SECRET"), workspaceId: need("FYSTACK_WORKSPACE_ID") },
    funderSecret: need("FUNDER_SECRET"),
  }
}

/** Everything the app needs from Fystack, Stellar and the contract. Server only. */
export function createPayments(cfg: PaymentsConfig, deps: PaymentsDeps = {}) {
  const chain = createChain(cfg, deps.chain)
  const channels = deps.channels ?? new ChannelsClient({ baseUrl: cfg.channelsUrl, apiKey: cfg.channelsApiKey })
  return {
    ...createFystack(cfg, { sleep: chain.sleep, fetch: chain.fetch, ...deps.fystack }),
    ...createStellar(chain),
    txUrl,
    contract: createContract(chain, channels),
  }
}

export type Payments = ReturnType<typeof createPayments>
