// Runs four stories on testnet with the real contract and checks the balances.
// Run: pnpm --filter @levanta/payments exec tsx scripts/journeys.ts
import * as S from "@stellar/stellar-sdk"
import { createIdentity, createReport, groupRoot } from "@levanta/alarm"
import { configFromEnv, createPayments, toStroops, txUrl } from "../src/index.ts"

process.loadEnvFile(new URL("../../../.env.local", import.meta.url).pathname)
const cfg = configFromEnv()
const p = createPayments(cfg)
const { DEMO_COMPANY_SECRET: companySecret = "", DEMO_CONTRACTOR_SECRET: contractorSecret = "" } = process.env
const file = (n: string) => new URL(`../../../app/public/semaphore/semaphore-10.${n}`, import.meta.url).pathname
const artifacts = { wasm: file("wasm"), zkey: file("zkey") }
const usdc = new S.Asset("USDC", cfg.usdcIssuer)
const WAIT = 75
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = (story: string, what: string, hash?: string | null) => console.log(`[${story}] ${what}${hash ? " " + txUrl(hash) : ""}`)

async function balance(address: string): Promise<bigint> {
  const a = (await (await fetch(`${cfg.horizonUrl}/accounts/${address}`)).json()) as { balances: { asset_code?: string; asset_issuer?: string; balance: string }[] }
  return toStroops(a.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === cfg.usdcIssuer)?.balance ?? "0")
}

// Payout accounts of this run, so balances are exact.
async function payoutAccount() {
  const k = S.Keypair.random()
  await fetch("https://friendbot.stellar.org?addr=" + k.publicKey())
  await trust(k)
  return k
}

/** limit "0" removes the trustline, so the account can no longer receive USDC. */
async function trust(k: S.Keypair, limit?: string) {
  const rpc = new S.rpc.Server(cfg.rpcUrl)
  const tx = new S.TransactionBuilder(await rpc.getAccount(k.publicKey()), { fee: "10000", networkPassphrase: cfg.networkPassphrase }).addOperation(S.Operation.changeTrust({ asset: usdc, limit })).setTimeout(60).build()
  tx.sign(k)
  const r = await rpc.pollTransaction((await rpc.sendTransaction(tx)).hash)
  if (r.status !== "SUCCESS") throw new Error("changeTrust failed")
}

async function deposit(mailbox: string, amount: string) {
  const funder = S.Keypair.fromSecret(cfg.funderSecret)
  const rpc = new S.rpc.Server(cfg.rpcUrl)
  const tx = new S.TransactionBuilder(await rpc.getAccount(funder.publicKey()), { fee: "10000", networkPassphrase: cfg.networkPassphrase }).addOperation(S.Operation.payment({ destination: mailbox, asset: usdc, amount })).setTimeout(60).build()
  tx.sign(funder)
  const r = await rpc.pollTransaction((await rpc.sendTransaction(tx)).hash)
  if (r.status !== "SUCCESS") throw new Error("deposit failed")
}

const people = Array.from({ length: 10 }, createIdentity)
const commitments = people.map((x) => x.commitment)
const root = groupRoot(commitments)
const contractor = S.Keypair.fromSecret(contractorSecret).publicKey()

async function open(story: string) {
  const [companyKey, contractorKey] = [await payoutAccount(), await payoutAccount()]
  const [companyPayout, contractorPayout] = [companyKey.publicKey(), contractorKey.publicKey()]
  const g = await p.contract.createGroup({ companySecret, contractor, companyPayout, contractorPayout, root, members: 10, threshold: 2 })
  await p.contract.approveGroup({ contractorSecret, group: g.value, root, threshold: 2, contractorPayout })
  const mailbox = await p.createMailbox()
  const pay = await p.contract.createPayment({ companySecret, mailboxSecret: mailbox.secret, group: g.value, total: "10", wages: "7", wait: WAIT, deadline: Math.floor(Date.now() / 1000) + 3600 })
  await p.lockMailbox(mailbox.secret)
  await deposit(mailbox.address, "10")
  log(story, `payment ${pay.value} opened`, pay.hash)
  log(story, "collected", (await p.contract.collect(pay.value)).hash)
  return { id: pay.value, companyKey, companyPayout, contractorPayout }
}

async function raise(story: string, id: number, who: number) {
  const topic = await p.contract.topic(id)
  const report = await createReport({ secret: people[who]!.secret, commitments, topic, artifacts })
  const r = await p.contract.raiseHand({ payment: id, report })
  log(story, `hand ${r.value} raised`, r.hash)
  return report
}

async function releaseWhenDue(story: string, id: number) {
  const { waitEnds } = await p.contract.getPayment(id)
  await sleep(Math.max(0, Number(waitEnds) * 1000 - Date.now()) + 8000)
  log(story, "released", (await p.contract.release(id)).hash)
}

async function check(story: string, x: { id: number; companyPayout: string; contractorPayout: string }, company: string, contractorGets: string) {
  const got = [await balance(x.companyPayout), await balance(x.contractorPayout)]
  const ok = got[0] === toStroops(company) && got[1] === toStroops(contractorGets)
  log(story, `${ok ? "OK" : "WRONG"} status ${(await p.contract.getPayment(x.id)).status}, company ${got[0]}, contractor ${got[1]} stroops`)
  if (!ok) process.exitCode = 1
}

async function rejected(story: string, what: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    log(story, `WRONG: ${what} was accepted`)
    process.exitCode = 1
  } catch (e) {
    log(story, `OK rejected: ${what} (${(e as { codeName?: string }).codeName ?? (e as Error).message})`)
  }
}

await p.acquireUsdc("45")

const a = await open("A")
log("A", "declared", (await p.contract.declare({ contractorSecret, payment: a.id })).hash)
await raise("A", a.id, 0) // one hand is not enough
await rejected("A", "release before the wait ends", () => p.contract.release(a.id))

const b = await open("B")
log("B", "declared", (await p.contract.declare({ contractorSecret, payment: b.id })).hash)
const used = await raise("B", b.id, 1)
await rejected("B", "same person twice", () => p.contract.raiseHand({ payment: b.id, report: used }))
await raise("B", b.id, 2)
await rejected("B", "release while frozen", () => p.contract.release(b.id))
log("B", "declared again", (await p.contract.declare({ contractorSecret, payment: b.id })).hash)
await rejected("B", "report of the previous round", () => p.contract.raiseHand({ payment: b.id, report: used }))

const c = await open("C")
log("C", "declared", (await p.contract.declare({ contractorSecret, payment: c.id })).hash)
await raise("C", c.id, 3)
await raise("C", c.id, 4)
await rejected("C", "settle by a stranger before the deadline", () => p.contract.settle({ payment: c.id }))
log("C", "settled by the contractor", (await p.contract.settle({ payment: c.id, contractorSecret })).hash)

const d = await open("D")
log("D", "declared", (await p.contract.declare({ contractorSecret, payment: d.id })).hash)
await raise("D", d.id, 5)
await raise("D", d.id, 6)
await trust(d.companyKey, "0") // the company blocks its own account
log("D", "settled while the company cannot receive", (await p.contract.settle({ payment: d.id, contractorSecret })).hash)
const owed = await p.contract.owed(d.id)
const held = owed.company === "7" && owed.contractor === "0" && (await balance(d.contractorPayout)) === toStroops("3")
log("D", `${held ? "OK" : "WRONG"} contractor paid, still owed to the company: ${owed.company}`)
if (!held) process.exitCode = 1
await trust(d.companyKey)
log("D", "claimed", (await p.contract.claim(d.id)).hash)
await rejected("D", "claim twice", () => p.contract.claim(d.id))

await releaseWhenDue("A", a.id)
await releaseWhenDue("B", b.id)
await check("A", a, "0", "10")
await check("B", b, "0", "10")
await check("C", c, "7", "3")
await check("D", d, "7", "3")
process.exit()
