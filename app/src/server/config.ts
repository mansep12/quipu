import { resolve } from "node:path"
import { Keypair } from "@stellar/stellar-sdk"

export interface ServerConfig {
  databaseUrl: string
  contractId: string
  usdcIssuer: string
  horizonUrl: string
  rpcUrl: string
  networkPassphrase: string
  /** Signs the deposits of demo payments; the payments package holds its own copy for contract calls. */
  funderSecret: string
  funderPublic: string
  /** Sign for both parties of every payment and receive the demo payouts. */
  demoCompanySecret: string
  demoContractorSecret: string
  demoCompanyPublic: string
  demoContractorPublic: string
  companyWalletId: string
  contractorWalletId: string
  operatorToken: string
  cronSecret: string
  /** Key material for the mailbox secret. See crypto.ts. */
  mailboxKeySource: string
  /** Folder with semaphore-10.wasm and semaphore-10.zkey, for the simulated members' proofs. */
  artifactsDir: string
  /** For cookies: true when served over https. */
  secureCookies: boolean
}

const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): ServerConfig {
  const need = (k: string) => {
    const v = env[k]
    if (!v) throw new Error(`missing environment variable ${k}`)
    return v
  }
  const funderSecret = need("FUNDER_SECRET")
  const demoCompanySecret = need("DEMO_COMPANY_SECRET")
  const demoContractorSecret = need("DEMO_CONTRACTOR_SECRET")
  return {
    ...TESTNET,
    databaseUrl: need("DATABASE_URL"),
    contractId: need("CONTRACT_ID"),
    funderSecret,
    funderPublic: Keypair.fromSecret(funderSecret).publicKey(),
    demoCompanySecret,
    demoContractorSecret,
    demoCompanyPublic: Keypair.fromSecret(demoCompanySecret).publicKey(),
    demoContractorPublic: Keypair.fromSecret(demoContractorSecret).publicKey(),
    companyWalletId: need("FYSTACK_COMPANY_WALLET_ID"),
    contractorWalletId: need("FYSTACK_CONTRACTOR_WALLET_ID"),
    operatorToken: need("OPERATOR_TOKEN"),
    cronSecret: need("CRON_SECRET"),
    // MAILBOX_KEY is optional; without it the key comes from FUNDER_SECRET, which only ever lives in the server environment.
    mailboxKeySource: env.MAILBOX_KEY || funderSecret,
    artifactsDir: env.SEMAPHORE_ARTIFACTS_DIR || resolve(process.cwd(), "public/semaphore"),
    secureCookies: env.NODE_ENV === "production" && env.INSECURE_COOKIES !== "1",
  }
}
