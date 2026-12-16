import { createHash } from "node:crypto"
import { mkdirSync, renameSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Address } from "@stellar/stellar-sdk"
import { Identity as SemaphoreIdentity } from "@semaphore-protocol/identity"
import { zKey } from "snarkjs"
import { commitmentOf, createReport, groupRoot } from "../src/index.ts"
import { closeSnark } from "../src/close.ts"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
const artifacts = { wasm: resolve(root, "app/public/semaphore/semaphore-10.wasm"), zkey: resolve(root, "app/public/semaphore/semaphore-10.zkey") }
const CONTRACT = "CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR"

const be32 = (n: number) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n].map((x) => x & 255))
const topicOf = (payment: number, round: number) =>
  createHash("sha256").update(new Address(CONTRACT).toScVal().toXDR()).update(be32(payment)).update(be32(round)).digest("hex")

const group = (prefix: string) => [...Array(10)].map((_, i) => new SemaphoreIdentity(`${prefix}-${i}`).export())
const members = group("levanta-fixture-member")
const outsiders = group("levanta-fixture-outsider")
const commitments = members.map(commitmentOf)

const h = (n: string) => BigInt(n).toString(16).padStart(64, "0")
const g1 = (p: string[]) => h(p[0]!) + h(p[1]!)
const g2 = (p: string[][]) => h(p[0]![1]!) + h(p[0]![0]!) + h(p[1]![1]!) + h(p[1]![0]!)
const v = await zKey.exportVerificationKey(artifacts.zkey)
const vk = { alpha: g1(v.vk_alpha_1), beta: g2(v.vk_beta_2), gamma: g2(v.vk_gamma_2), delta: g2(v.vk_delta_2), ic: v.IC.map(g1) }

const reports = []
const wanted: [number, number, number][] = [
  ...[1, 2, 3].flatMap((round) => [0, 1, 2].map((m): [number, number, number] => [1, round, m])),
  [2, 1, 0], [2, 1, 1],
]
for (const [payment, round, member] of wanted) {
  const r = await createReport({ secret: members[member]!, commitments, topic: topicOf(payment, round), artifacts })
  reports.push({ payment, round, member, proof: r.proof, code: r.code })
}
const o = await createReport({ secret: outsiders[0]!, commitments: outsiders.map(commitmentOf), topic: topicOf(1, 1), artifacts })

const reportsJson = { contract: CONTRACT, root: groupRoot(commitments), members: 10, reports, outsider: { payment: 1, round: 1, proof: o.proof, code: o.code } }

// Write both files last and atomically, so nobody reads a half written file.
const dir = resolve(root, "packages/alarm/fixtures")
mkdirSync(dir, { recursive: true })
for (const [name, data] of [["vk.json", vk], ["reports.json", reportsJson]] as const) {
  writeFileSync(resolve(dir, name + ".tmp"), JSON.stringify(data, null, 2) + "\n")
  renameSync(resolve(dir, name + ".tmp"), resolve(dir, name))
}
await closeSnark()
