import { createHash } from "node:crypto"
import { expect } from "vitest"
import { toStroops } from "@levanta/payments"
import { ApiError } from "../../src/server/errors"
import { CONTRACTOR, COMPANY, FUNDER, fakeProofs, paymentRow, type TestProcess, type World } from "./fakes"

export const sha = (s: string) => createHash("sha256").update(s).digest("hex")

/** A visitor opens a demo and joins with a new identity. */
export async function joinDemo(p: TestProcess): Promise<{ id: number; commitment: string }> {
  const demo = await p.engine.createDemo({ people: 1 })
  const { commitment } = fakeProofs().newIdentity()
  await p.engine.useInvitation(demo.invitations[0]!, commitment)
  return { id: demo.paymentId, commitment }
}

const tolerated = ["wrong_status", "busy", "too_late", "already_reported"]
async function tolerate<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ApiError && tolerated.includes(e.code)) return undefined
    throw e
  }
}

export const visitorReport = (id: number, round: number) => ({
  paymentId: id,
  proof: { a: "0".repeat(128), b: "0".repeat(256), c: "0".repeat(128) },
  code: sha(`visitor|${id}|${round}`),
})

/**
 * The whole demo story, one move at a time, from whatever state the network is in:
 * declare, two simulated hands, the visitor's report, frozen, declare again, wait, paid.
 */
export async function play(p: TestProcess, w: World, id: number, maxTurns = 400): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn++) {
    await p.engine.advance(id)
    const v = await p.engine.view(id)
    if ((await paymentRow(p, id)).stage === "done") return
    if (v.status === "funded" && v.round === 0) await tolerate(() => p.engine.declare(id))
    else if (v.status === "waiting" && v.round === 1 && v.reports === 2) await tolerate(() => p.engine.report(visitorReport(id, 1)))
    else if (v.status === "frozen" && v.round === 1) await tolerate(() => p.engine.declare(id))
    w.clock += 4000
  }
  throw new Error("the demo did not finish")
}

/** What must be true once a demo has run to its end, however many times it was interrupted. */
export async function expectDemoPaid(p: TestProcess, w: World, id: number): Promise<void> {
  const v = await p.engine.view(id)
  expect(v.status).toBe("paid")
  expect(v.round).toBe(2)
  expect((await paymentRow(p, id)).stage).toBe("done")
  expect((await paymentRow(p, id)).mailboxSecretEnc).toBeNull()

  // Never twice.
  expect(w.payments).toHaveLength(1)
  expect(w.groups).toHaveLength(1)
  const mailbox = (await paymentRow(p, id)).mailboxAddress!
  expect(w.transfers.filter((t) => t.to === mailbox)).toHaveLength(1)
  expect(w.count("declare")).toBe(2)
  expect(w.count("collect")).toBe(1)
  expect(w.count("release")).toBe(1)
  expect(w.transfers.filter((t) => t.from === CONTRACTOR)).toHaveLength(1)

  // The contractor payout got 100 and sent it back: the funder holds what it started with.
  expect(w.balance(FUNDER)).toBe(toStroops("1000"))
  expect(w.balance(CONTRACTOR)).toBe(0n)
  expect(w.balance(COMPANY)).toBe(0n)

  // Real links, one per event, newest first.
  const kinds = v.history.map((e) => e.kind)
  expect(kinds).toContain("created")
  expect(kinds).toContain("funded")
  expect(kinds.filter((k) => k === "declared")).toHaveLength(2)
  expect(kinds).toContain("frozen")
  expect(kinds).toContain("paid")
}
