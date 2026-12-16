import * as S from "@stellar/stellar-sdk"
import type { PaymentsConfig } from "../src/types.ts"

export const ISSUER = S.Keypair.random().publicKey()
export const CONTRACT = S.StrKey.encodeContract(Buffer.alloc(32, 7))

export function testConfig(): PaymentsConfig {
  return {
    rpcUrl: "http://rpc.invalid",
    horizonUrl: "http://horizon.invalid",
    networkPassphrase: S.Networks.TESTNET,
    contractId: CONTRACT,
    usdcIssuer: ISSUER,
    channelsUrl: "http://channels.invalid",
    channelsApiKey: "k",
    fystack: { apiKey: "key", apiSecret: "secret", workspaceId: "11111111-1111-4111-8111-111111111111" },
    funderSecret: S.Keypair.random().secret(),
  }
}

export const noSleep = async () => {}

import { vi } from "vitest"

export function successSim(retval: S.xdr.ScVal = S.xdr.ScVal.scvVoid(), auth: S.xdr.SorobanAuthorizationEntry[] = []) {
  return { _parsed: true, latestLedger: 1, result: { auth, retval }, minResourceFee: "100", transactionData: new S.SorobanDataBuilder() }
}

/** An rpc that accepts everything and confirms every transaction. Override what a test cares about. */
export function fakeRpc(over: Record<string, (...a: any[]) => unknown> = {}) {
  return {
    getAccount: vi.fn(async (id: string) => new S.Account(id, "100")),
    simulateTransaction: vi.fn(async () => successSim()),
    sendTransaction: vi.fn(async () => ({ status: "PENDING" })),
    getTransaction: vi.fn(async () => ({ status: "SUCCESS", returnValue: S.xdr.ScVal.scvVoid() })),
    getLatestLedger: vi.fn(async () => ({ sequence: 1000 })),
    getLedgerEntries: vi.fn(async () => ({ entries: [] })),
    ...Object.fromEntries(Object.entries(over).map(([k, f]) => [k, vi.fn(f)])),
  }
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}
