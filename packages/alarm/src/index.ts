import { Identity as SemaphoreIdentity } from "@semaphore-protocol/identity"
import { Group } from "@semaphore-protocol/group"
import { generateProof } from "@semaphore-protocol/proof"
import { groth16 } from "snarkjs"
import { keccak256 } from "./keccak"

export const DEPTH = 10
const MAX_MEMBERS = 2 ** DEPTH
const FIXED_MESSAGE = 1n

export interface Identity { secret: string; commitment: string }
export interface Report { proof: { a: string; b: string; c: string }; code: string }
export interface Artifacts { wasm: string; zkey: string }

const hex = (n: bigint | string): string => BigInt(n).toString(16).padStart(64, "0")
const isHex32 = (s: string): boolean => /^[0-9a-f]{64}$/.test(s)

function load(secret: string): SemaphoreIdentity {
  if (typeof secret !== "string" || !/^[A-Za-z0-9+/]{8,}={0,2}$/.test(secret)) throw new Error("The secret is not valid")
  try {
    return SemaphoreIdentity.import(secret)
  } catch {
    throw new Error("The secret is not valid")
  }
}

function toGroup(commitments: string[]): Group {
  if (commitments.length > MAX_MEMBERS) throw new Error(`A group has at most ${MAX_MEMBERS} members`)
  if (!commitments.every(isHex32)) throw new Error("Commitments must be 64 lowercase hex characters")
  return new Group(commitments.map((c) => BigInt("0x" + c)))
}

export function createIdentity(): Identity {
  const identity = new SemaphoreIdentity()
  return { secret: identity.export(), commitment: hex(identity.commitment) }
}

export function commitmentOf(secret: string): string {
  return hex(load(secret).commitment)
}

export function groupRoot(commitments: string[]): string {
  return hex(toGroup(commitments).root)
}

export function isMember(secret: string, commitments: string[]): boolean {
  return commitments.includes(commitmentOf(secret))
}

export async function createReport(input: {
  secret: string
  commitments: string[]
  topic: string
  artifacts: Artifacts
}): Promise<Report> {
  const { secret, commitments, topic, artifacts } = input
  if (!isHex32(topic)) throw new Error("The topic must be 64 lowercase hex characters")
  if (!artifacts?.wasm || !artifacts?.zkey) throw new Error("Proof artifacts are required")
  const identity = load(secret)
  if (!isMember(secret, commitments)) throw new Error("This person is not in the group")
  const proof = await generateProof(identity, toGroup(commitments), FIXED_MESSAGE, BigInt("0x" + topic), DEPTH, artifacts)
  const p = proof.points.map(hex)
  return { proof: { a: p[0]! + p[1]!, b: p.slice(2, 6).join(""), c: p[6]! + p[7]! }, code: hex(proof.nullifier) }
}

const num = (h: string, i: number, len = 64): string => BigInt("0x" + h.slice(i * len, (i + 1) * len)).toString()
const g1 = (h: string): string[] => [num(h, 0), num(h, 1), "1"]
// Contract encoding is x.c1 then x.c0; snarkjs wants [c0, c1].
const g2 = (h: string): string[][] => [[num(h, 1), num(h, 0)], [num(h, 3), num(h, 2)], ["1", "0"]]

const semaphoreHash = (hexValue: string): string => {
  const bytes = Uint8Array.from(hexValue.match(/../g)!.map((b) => parseInt(b, 16)))
  return (BigInt("0x" + [...keccak256(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("")) >> 8n).toString()
}

interface VerifyingKeyHex { alpha: string; beta: string; gamma: string; delta: string; ic: string[] }

export async function checkReport(input: {
  report: Report
  root: string
  topic: string
  vk: unknown
}): Promise<boolean> {
  const { report, root, topic } = input
  const vk = input.vk as VerifyingKeyHex
  const { a, b, c } = report.proof
  const shape: [string, string, number][] = [[a, "a", 128], [b, "b", 256], [c, "c", 128], [report.code, "code", 64], [root, "root", 64], [topic, "topic", 64]]
  if (!shape.every(([v, , len]) => new RegExp(`^[0-9a-f]{${len}}$`).test(v))) return false
  const r = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
  if (BigInt("0x" + root) >= r || BigInt("0x" + report.code) >= r) return false
  const snarkVk = {
    protocol: "groth16",
    curve: "bn128",
    nPublic: 4,
    vk_alpha_1: g1(vk.alpha),
    vk_beta_2: g2(vk.beta),
    vk_gamma_2: g2(vk.gamma),
    vk_delta_2: g2(vk.delta),
    IC: vk.ic.map(g1),
  }
  const snarkProof = { protocol: "groth16", curve: "bn128", pi_a: g1(a), pi_b: g2(b), pi_c: g1(c) }
  const signals = [BigInt("0x" + root).toString(), BigInt("0x" + report.code).toString(), semaphoreHash(hex(FIXED_MESSAGE)), semaphoreHash(topic)]
  try {
    return await groth16.verify(snarkVk, signals, snarkProof)
  } catch {
    return false
  }
}
