// Prepares the demo accounts on testnet. Safe to run again.
// Run from app/: ../node_modules/.bin/tsx scripts/setup-demo.ts
import * as S from "@stellar/stellar-sdk"
import { configFromEnv as paymentsConfig, createPayments, toStroops } from "@levanta/payments"
import { configFromEnv } from "../src/server/config"
import "../src/server/env"

const short = (a: string) => `${a.slice(0, 5)}...${a.slice(-4)}`

async function main() {
  const cfg = configFromEnv()
  const rpc = new S.rpc.Server(cfg.rpcUrl)
  const usdc = new S.Asset("USDC", cfg.usdcIssuer)

  for (const [name, secret] of [["demo company", cfg.demoCompanySecret], ["demo contractor", cfg.demoContractorSecret]] as const) {
    const key = S.Keypair.fromSecret(secret)
    const account = (await (await fetch(`${cfg.horizonUrl}/accounts/${key.publicKey()}`)).json()) as { balances?: { asset_code?: string; asset_issuer?: string }[] }
    if (account.balances?.some((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)) {
      console.log(`${name} ${short(key.publicKey())}: USDC trustline already there`)
      continue
    }
    const tx = new S.TransactionBuilder(await rpc.getAccount(key.publicKey()), { fee: "100000", networkPassphrase: cfg.networkPassphrase })
      .addOperation(S.Operation.changeTrust({ asset: usdc }))
      .setTimeout(60)
      .build()
    tx.sign(key)
    const sent = await rpc.sendTransaction(tx)
    const done = await rpc.pollTransaction(sent.hash)
    if (done.status !== "SUCCESS") throw new Error(`${name}: trustline transaction failed`)
    console.log(`${name} ${short(key.publicKey())}: USDC trustline created`)
  }

  const payments = createPayments(paymentsConfig())
  const want = 120
  const have = await payments.funderUsdc()
  if (toStroops(have) < toStroops(String(want))) {
    const r = await payments.acquireUsdc(String(Math.ceil(want - Number(have))))
    console.log(`funder USDC: ${have} -> ${r.balance}`)
  } else {
    console.log(`funder USDC: ${have} (enough)`)
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(String((e as Error).message).slice(0, 300))
    process.exit(1)
  },
)
