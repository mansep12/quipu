// Deploys contracts/levanta with the verifying key in packages/alarm/fixtures/vk.json and prints the contract id.
// Run: pnpm --filter @levanta/payments exec tsx scripts/deploy.ts   (needs FUNDER_SECRET in ../../.env.local)
import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import * as S from "@stellar/stellar-sdk"
import { verifyingKeyScVal, type VerifyingKeyJson } from "../src/encode.ts"

const WASM = new URL("../../../contracts/levanta/target/wasm32v1-none/release/levanta.wasm", import.meta.url)
const VK = new URL("../../alarm/fixtures/vk.json", import.meta.url)
const RPC_URL = "https://soroban-testnet.stellar.org"
const PASSPHRASE = S.Networks.TESTNET

process.loadEnvFile(new URL("../../../.env.local", import.meta.url).pathname)
const funder = S.Keypair.fromSecret(process.env.FUNDER_SECRET ?? "")
const rpc = new S.rpc.Server(RPC_URL)

async function send(op: S.xdr.Operation): Promise<S.rpc.Api.GetSuccessfulTransactionResponse> {
  const account = await rpc.getAccount(funder.publicKey())
  const tx = new S.TransactionBuilder(account, { fee: "1000000", networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(120).build()
  const prepared = await rpc.prepareTransaction(tx)
  prepared.sign(funder)
  const sent = await rpc.sendTransaction(prepared)
  if (sent.status === "ERROR") throw new Error("the network rejected the transaction")
  const hash = Buffer.from(prepared.hash()).toString("hex")
  for (let i = 0; i < 40; i++) {
    const r = await rpc.getTransaction(hash)
    if (r.status === "SUCCESS") return r
    if (r.status === "FAILED") throw new Error(`transaction failed: ${hash}`)
    await new Promise((res) => setTimeout(res, 2000))
  }
  throw new Error(`outcome unknown, check ${hash} before trying again`)
}

const wasm = readFileSync(WASM)
const vk = JSON.parse(readFileSync(VK, "utf8")) as VerifyingKeyJson

await send(S.Operation.uploadContractWasm({ wasm }))
const created = await send(
  S.Operation.createCustomContract({
    address: new S.Address(funder.publicKey()),
    wasmHash: createHash("sha256").update(wasm).digest(),
    salt: randomBytes(32),
    constructorArgs: [verifyingKeyScVal(vk)],
  }),
)
console.log(S.scValToNative(created.returnValue!))
