import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Address } from "@stellar/stellar-sdk"
import { checkReport, commitmentOf, createIdentity, createReport, groupRoot, isMember, type Report } from "../src/index"
import { closeSnark } from "../src/close"
import { keccak256 } from "../src/keccak"

const repo = resolve(import.meta.dirname, "../../..")
const artifacts = { wasm: resolve(repo, "app/public/semaphore/semaphore-10.wasm"), zkey: resolve(repo, "app/public/semaphore/semaphore-10.zkey") }
const readJson = (f: string) => JSON.parse(readFileSync(resolve(repo, "packages/alarm/fixtures", f), "utf8"))
const sha256 = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex")
const vk = readJson("vk.json")
const topic = "11".repeat(32)
const otherTopic = "22".repeat(32)

const people = [...Array(10)].map(() => createIdentity())
const commitments = people.map((p) => p.commitment)
const root = groupRoot(commitments)
let report: Report

afterAll(closeSnark)
beforeAll(async () => {
  report = await createReport({ secret: people[3]!.secret, commitments, topic, artifacts })
}, 60_000)

describe("artifacts", () => {
  // Same bytes that https://snark-artifacts.pse.dev/semaphore/4.13.0/semaphore-10.{wasm,zkey} serves.
  it("are the official 4.13.0 files for depth 10", () => {
    expect(sha256(artifacts.wasm)).toBe("1e9e1e3ad9917164bc96c751e32fae724400b92063f5a2cfd22ca64674bf4f96")
    expect(sha256(artifacts.zkey)).toBe("f644af6753be9d48454d8f9bb74bf2e9a416dd7d1a704c3cf1d50e535969a19a")
  })
})

describe("keccak256", () => {
  it("matches known vectors", () => {
    const h = (s: string) => Buffer.from(keccak256(Buffer.from(s))).toString("hex")
    expect(h("")).toBe("c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470")
    expect(h("abc")).toBe("4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45")
  })
})

describe("identity and group", () => {
  it("restores an identity from its secret", () => {
    const id = createIdentity()
    expect(commitmentOf(id.secret)).toBe(id.commitment)
    expect(id.commitment).toMatch(/^[0-9a-f]{64}$/)
    expect(createIdentity().secret).not.toBe(id.secret)
  })
  it("gives another root when the order changes", () => {
    expect(groupRoot([...commitments].reverse())).not.toBe(root)
    expect(groupRoot(commitments)).toBe(root)
    expect(root).toMatch(/^[0-9a-f]{64}$/)
  })
  it("knows who is in the list", () => {
    expect(isMember(people[0]!.secret, commitments)).toBe(true)
    expect(isMember(createIdentity().secret, commitments)).toBe(false)
  })
})

describe("report", () => {
  it("verifies", async () => {
    expect(await checkReport({ report, root, topic, vk })).toBe(true)
  })
  it("fails with changed code, topic, root or proof", async () => {
    const code = (BigInt("0x" + report.code) + 1n).toString(16).padStart(64, "0")
    expect(await checkReport({ report: { ...report, code }, root, topic, vk })).toBe(false)
    expect(await checkReport({ report, root, topic: otherTopic, vk })).toBe(false)
    expect(await checkReport({ report, root: groupRoot([...commitments].reverse()), topic, vk })).toBe(false)
    const c = report.proof.c.slice(0, 63) + (report.proof.c.endsWith("0") ? "1" : "0")
    expect(await checkReport({ report: { ...report, proof: { ...report.proof, c } }, root, topic, vk })).toBe(false)
  })
  it("rejects values at or above the field size", async () => {
    const r = "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001"
    expect(await checkReport({ report: { ...report, code: r }, root, topic, vk })).toBe(false)
  })
  it("refuses an outsider", async () => {
    const outsider = createIdentity()
    const error = await createReport({ secret: outsider.secret, commitments, topic, artifacts }).catch((e: Error) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/not in the group/)
    expect((error as Error).message).not.toContain(outsider.secret)
  })
  it("rejects a malformed secret without echoing it", () => {
    const bad = "not-a-secret!"
    expect(() => commitmentOf(bad)).toThrow(/not valid/)
    expect(() => commitmentOf(bad)).not.toThrow(bad)
  })
  it("gives the same code for the same person and topic, another for another topic", async () => {
    const again = await createReport({ secret: people[3]!.secret, commitments, topic, artifacts })
    expect(again.code).toBe(report.code)
    const other = await createReport({ secret: people[3]!.secret, commitments, topic: otherTopic, artifacts })
    expect(other.code).not.toBe(report.code)
    expect(await checkReport({ report: other, root, topic: otherTopic, vk })).toBe(true)
  }, 60_000)
  it("does not contain the secret or the commitment", () => {
    const text = JSON.stringify(report)
    for (const p of [people[3]!, ...people]) {
      expect(text).not.toContain(p.secret)
      expect(text).not.toContain(p.commitment)
    }
  })
})

describe("fixtures in the repository", () => {
  const f = readJson("reports.json")
  const be32 = (n: number) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n].map((x) => x & 255))
  const topicOf = (payment: number, round: number) =>
    createHash("sha256").update(new Address(f.contract).toScVal().toXDR()).update(be32(payment)).update(be32(round)).digest("hex")

  it("have the agreed shape", () => {
    expect(f.contract).toBe("CADQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQP5KR")
    expect(f.members).toBe(10)
    expect(f.reports).toHaveLength(11)
    expect(vk.ic).toHaveLength(5)
  })
  it("verify against the group root", async () => {
    for (const r of f.reports) expect(await checkReport({ report: r, root: f.root, topic: topicOf(r.payment, r.round), vk })).toBe(true)
  }, 60_000)
  it("have an outsider that verifies only against its own group", async () => {
    const o = f.outsider
    expect(await checkReport({ report: o, root: f.root, topic: topicOf(o.payment, o.round), vk })).toBe(false)
  })
  it("have distinct codes per person and topic", () => {
    expect(new Set(f.reports.map((r: Report) => r.code)).size).toBe(f.reports.length)
  })
})
