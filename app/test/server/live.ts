// End-to-end demo on testnet against a running dev server. Spends testnet funds only.
//   NEXT_DIST_DIR=.next-server npx next dev -p 3200    (in another terminal)
//   ../node_modules/.bin/tsx test/server/live.ts [http://localhost:3200]
import { join } from "node:path"
import { createIdentity, createReport } from "@levanta/alarm"
import { configFromEnv } from "../../src/server/config"
import "../../src/server/env"
import type { DemoCreated, GroupMembers, PaymentView, TxResult, UseInvitationResult } from "../../src/lib/types"

const base = process.argv[2] ?? "http://localhost:3200"
const start = Date.now()
const stamp = () => `${((Date.now() - start) / 1000).toFixed(1).padStart(6)}s`
const timings: [string, number][] = []
let mark = Date.now()
const lap = (what: string) => {
  timings.push([what, (Date.now() - mark) / 1000])
  console.log(`${stamp()}  ${what} (+${((Date.now() - mark) / 1000).toFixed(1)}s)`)
  mark = Date.now()
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, { method: body === undefined && !path.includes("/declare") && !path.includes("/demo") ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
  const json = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new Error(`${path}: ${json.error ?? res.status}`)
  return json
}
const post = <T>(path: string, body?: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => {
  const j = (await r.json()) as T & { error?: string }
  if (!r.ok) throw new Error(`${path}: ${j.error ?? r.status}`)
  return j
})
const view = (id: number) => call<PaymentView>(`/api/payments/${id}`)

async function until(what: string, id: number, ok: (v: PaymentView) => boolean, maxSeconds = 240): Promise<PaymentView> {
  const limit = Date.now() + maxSeconds * 1000
  let last = ""
  for (;;) {
    const v = await view(id)
    const line = `${v.status} round ${v.round} reports ${v.reports}`
    if (line !== last) console.log(`${stamp()}    ${line}`)
    last = line
    if (ok(v)) return v
    if (Date.now() > limit) throw new Error(`timed out waiting for ${what} (${line})`)
    await sleep(2000)
  }
}

const cfg = configFromEnv()
async function usdc(address: string): Promise<number> {
  const r = await fetch(`${cfg.horizonUrl}/accounts/${address}`)
  const a = (await r.json()) as { balances: { asset_code?: string; balance: string }[] }
  return Number(a.balances.find((b) => b.asset_code === "USDC")?.balance ?? 0)
}
const fail = (m: string): never => {
  throw new Error(`WRONG: ${m}`)
}
const expect = (cond: boolean, m: string) => (cond ? console.log(`${stamp()}  ok: ${m}`) : fail(m))

async function main() {
  const funder0 = await usdc(cfg.funderPublic)
  const contractor0 = await usdc(cfg.demoContractorPublic)

  const demo = await post<DemoCreated>("/api/demo", { people: 1 })
  const id = demo.paymentId
  lap(`demo ${id} created`)

  // A new identity joins with the invitation. The secret never leaves this script.
  const me = createIdentity()
  const joined = await post<UseInvitationResult>("/api/invitations/use", { code: demo.invitations[0]!, commitment: me.commitment })
  expect(joined.members === 22 && joined.threshold === 3, "22 members, threshold 3")
  lap("joined, list closed")
  const second = await post("/api/invitations/use", { code: demo.invitations[0]!, commitment: createIdentity().commitment }).catch((e: Error) => e.message)
  expect(String(second).endsWith("invitation_used"), "a used invitation is refused")

  const funded = await until("funded", id, (v) => v.status === "funded", 300)
  lap("funded")
  expect(funded.simulatedDeposit && funded.mailbox !== null, "simulated deposit, mailbox visible")

  const members = await call<GroupMembers>(`/api/groups/${joined.groupId}/members`)
  expect(members.commitments.length === 22 && members.commitments.includes(me.commitment), "member list has 22 entries including mine")
  console.log(`${stamp()}    my place in the list: ${members.commitments.indexOf(me.commitment) + 1} of 22`)

  const declared = await post<TxResult>(`/api/payments/${id}/declare`)
  lap(`declared ${declared.txUrl}`)
  const hands = await until("two simulated hands", id, (v) => v.status === "waiting" && v.reports >= 2, 120)
  lap("two simulated hands seen")
  expect(hands.round === 1 && hands.topic.length === 64, "round 1 with a topic")

  const artifacts = { wasm: join(process.cwd(), "public/semaphore/semaphore-10.wasm"), zkey: join(process.cwd(), "public/semaphore/semaphore-10.zkey") }
  const report = await createReport({ secret: me.secret, commitments: members.commitments, topic: hands.topic, artifacts })
  lap("proof made")
  const sent = await post<TxResult>("/api/reports", { paymentId: id, proof: report.proof, code: report.code })
  const frozen = await until("frozen", id, (v) => v.status === "frozen", 60)
  lap(`third report sent, frozen ${sent.txUrl}`)
  expect(frozen.reports === 3, "frozen with 3 reports")
  const again = await post("/api/reports", { paymentId: id, proof: report.proof, code: report.code }).catch((e: Error) => e.message)
  expect(String(again).endsWith("too_late"), "a late report is refused")

  await post<TxResult>(`/api/payments/${id}/declare`)
  lap("declared again (round 2)")
  const waiting = await until("round 2", id, (v) => v.round === 2, 60)
  expect(waiting.waitEndsAt !== null, "waiting period running")
  await until("paid", id, (v) => v.status === "paid", 240)
  lap("paid after the wait")

  // The contractor received 100 and the server returns it to the funder.
  let peak = 0
  for (let i = 0; i < 60; i++) {
    peak = Math.max(peak, (await usdc(cfg.demoContractorPublic)) - contractor0)
    const back = (await usdc(cfg.funderPublic)) - funder0
    if (peak >= 99.99 && Math.abs(back) < 0.01 && Math.abs((await usdc(cfg.demoContractorPublic)) - contractor0) < 0.01) break
    await sleep(3000)
  }
  lap("demo payout received and returned")
  expect(peak >= 99.99, `contractor account received the 100 USDC (peak +${peak})`)
  expect(Math.abs((await usdc(cfg.funderPublic)) - funder0) < 0.01, "funder holds its USDC again")
  expect(Math.abs((await usdc(cfg.demoContractorPublic)) - contractor0) < 0.01, "contractor account back to its start")

  const final = await view(id)
  expect(final.history.every((e) => e.txUrl.includes("/tx/")), "every history entry links to a transaction")
  const bad = await Promise.all(final.history.map(async (e) => (await fetch(`${cfg.horizonUrl}/transactions/${e.txUrl.split("/").pop()}`)).status))
  expect(bad.every((s) => s === 200), `all ${final.history.length} history transactions exist on the network`)
  console.log(final.history.map((e) => `${e.kind}#${e.round}`).reverse().join(" -> "))

  console.log("\nTimings")
  for (const [what, s] of timings) console.log(`  ${s.toFixed(1).padStart(6)}s  ${what}`)
  console.log(`  ${((Date.now() - start) / 1000).toFixed(1).padStart(6)}s  total`)
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(String((e as Error).message).slice(0, 400))
    process.exit(1)
  },
)
