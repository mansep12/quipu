import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { toStroops } from "@levanta/payments"
import { eq } from "drizzle-orm"
import { decryptSecret } from "../../src/server/crypto"
import { invitations, joined, steps, withdrawalAttempts } from "../../src/db/schema"
import { toApiError } from "../../src/server/errors"
import { COMPANY, CONTRACTOR, FUNDER, World, fakeClassic, fakePayments, fakeProofs, freshDatabase, paymentRow, startProcess, stepRow, testConfig, type CrashPoint, type TestProcess } from "./fakes"
import { expectDemoPaid, joinDemo, play, sha, visitorReport } from "./scenario"

// Every test gets its own database, as the contract ids of its own fake network start at 1.
let db: Awaited<ReturnType<typeof freshDatabase>>
let open: TestProcess[] = []
beforeEach(async () => {
  db = await freshDatabase()
  open = []
}, 60_000)
afterEach(async () => {
  await Promise.all(open.map((p) => p.stop().catch(() => undefined)))
  await db.drop()
}, 60_000)

const spawn = (w: World) => {
  const p = startProcess(w, db.url)
  open.push(p)
  return p
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return "ok"
  } catch (e) {
    return toApiError(e).code
  }
}

describe("a demo from start to payment", () => {
  it("runs the whole story with real-looking history, then returns the money", async () => {
    const w = new World()
    const p = spawn(w)
    const { id } = await joinDemo(p)
    await play(p, w, id)
    await expectDemoPaid(p, w, id)

    const v = await p.engine.view(id)
    expect(v.history.every((e) => e.txUrl.startsWith("https://explorer.test/tx/"))).toBe(true)
    expect(v.simulatedDeposit).toBe(true)
    expect(v.members).toBe(22)
    expect(v.threshold).toBe(3)
    expect(v.mailbox).toMatch(/^GMAILBOX/)
  }, 60_000)

  it("shows the contract's status as soon as the payment exists, and the app's before that", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    expect((await p.engine.view(demo.paymentId)).status).toBe("enrolling")
    expect((await p.engine.view(demo.paymentId)).enrolled).toBe(21)
    await p.engine.useInvitation(demo.invitations[0]!, fakeProofs().newIdentity().commitment)
    expect((await p.engine.view(demo.paymentId)).status).toBe("preparing")
    await p.engine.advance(demo.paymentId)
    expect((await p.engine.view(demo.paymentId)).status).toBe("funded")
    w.payments[0]!.status = "Frozen"
    w.clock += 2000
    expect((await p.engine.view(demo.paymentId)).status).toBe("frozen")
  }, 60_000)

  it("the mailbox secret is stored encrypted and is gone once the mailbox is locked", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    await p.engine.advance(demo.paymentId) // enrolling: only the mailbox is created
    const before = await paymentRow(p, demo.paymentId)
    expect(before.mailboxSecretEnc).toMatch(/^v1\./)
    expect(before.mailboxSecretEnc).not.toContain(w.mailboxes[0]!)
    expect(decryptSecret(testConfig.mailboxKeySource, demo.paymentId, before.mailboxSecretEnc!)).toBe(`S${w.mailboxes[0]}`)
    expect(() => decryptSecret(testConfig.mailboxKeySource, demo.paymentId + 1, before.mailboxSecretEnc!)).toThrow()

    await p.engine.useInvitation(demo.invitations[0]!, fakeProofs().newIdentity().commitment)
    await p.engine.advance(demo.paymentId)
    expect((await paymentRow(p, demo.paymentId)).mailboxSecretEnc).toBeNull()
    expect(w.locked.size).toBe(1)
  }, 60_000)
})

describe("a crash after every step", () => {
  const points: CrashPoint[] = []
  for (const [call, nth] of [["createMailbox", 1], ["createGroup", 1], ["approveGroup", 1], ["createPayment", 1], ["lockMailbox", 1], ["sendUsdc", 1], ["collect", 1], ["declare", 1], ["raiseHand", 1], ["raiseHand", 2], ["raiseHand", 3], ["declare", 2], ["release", 1], ["sendUsdc", 2]] as const)
    for (const when of ["before", "after"] as const) points.push({ call, nth, when })

  it.each(points)("dies $when $call #$nth and resumes in another process without doing anything twice", async (point) => {
    const w = new World()
    w.crashAt = point
    const first = spawn(w)
    const { id } = await joinDemo(first)
    // The first process works until the crash point; its promise never settles.
    void play(first, w, id).catch(() => undefined)
    await w.crashed
    await first.kill()
    w.rearm()

    const second = spawn(w)
    await play(second, w, id)
    await expectDemoPaid(second, w, id)
  }, 120_000)
})

describe("two processes at once", () => {
  it("never repeat a step: one deposit, one group, one payment, two declarations", async () => {
    const w = new World()
    const a = spawn(w)
    const b = spawn(w)
    const { id } = await joinDemo(a)
    await Promise.all([play(a, w, id), play(b, w, id)])
    await expectDemoPaid(a, w, id)
  }, 120_000)

  it("only one of two simultaneous declarations reaches the contract", async () => {
    const w = new World()
    const a = spawn(w)
    const b = spawn(w)
    const { id } = await joinDemo(a)
    while ((await a.engine.view(id)).status !== "funded") await a.engine.advance(id)
    const results = await Promise.all([code(a.engine.declare(id)), code(b.engine.declare(id))])
    expect(results.filter((r) => r === "ok")).toHaveLength(1)
    expect(w.count("declare")).toBe(1)
  }, 60_000)

  it("the same report sent twice at once is counted once", async () => {
    const w = new World()
    const a = spawn(w)
    const b = spawn(w)
    const { id } = await joinDemo(a)
    while ((await a.engine.view(id)).status !== "funded") await a.engine.advance(id)
    await a.engine.declare(id)
    const results = await Promise.all([code(a.engine.report(visitorReport(id, 1))), code(b.engine.report(visitorReport(id, 1)))])
    expect(results.sort()).toEqual(["already_reported", "ok"])
    expect(w.payments[0]!.reports).toBe(1)
    await expect.poll(async () => (await a.engine.view(id)).history.filter((e) => e.kind === "hand_raised").length).toBe(1)
  }, 60_000)

  it.each([true, false])("a report still being written down when another process looks at the payment is in the history once, with its transaction (already listed by the network: %s)", async (listed) => {
    const w = new World()
    const base = fakePayments(w)
    let landed!: () => void
    let letGo!: () => void
    const hasLanded = new Promise<void>((r) => (landed = r))
    const held = new Promise<void>((r) => (letGo = r))
    // The transaction lands, and the answer reaches this process a moment later.
    const slow = { ...base, contract: { ...base.contract, raiseHand: async (p: Parameters<typeof base.contract.raiseHand>[0]) => {
      const r = await base.contract.raiseHand(p)
      landed()
      await held
      return r
    } } }
    const a = startProcess(w, db.url, { payments: slow })
    open.push(a)
    const b = listed ? spawn(w) : startProcess(w, db.url, { classic: { ...fakeClassic(w), eventTxs: async () => [] } })
    if (!listed) open.push(b)
    const { id } = await joinDemo(a)
    while ((await a.engine.view(id)).status !== "funded") await a.engine.advance(id)
    await a.engine.declare(id)

    const sending = a.engine.report(visitorReport(id, 1))
    await hasLanded
    await b.engine.advance(id)
    letGo()
    const { txUrl } = await sending
    const hands = async () => (await a.engine.view(id)).history.filter((e) => e.kind === "hand_raised").map((e) => e.txUrl)
    await expect.poll(hands).toEqual([txUrl])
    await new Promise((r) => setTimeout(r, 300))
    expect(await hands()).toEqual([txUrl])
  }, 60_000)
})

describe("the contract decides who can do what", () => {
  async function funded(w: World) {
    const p = spawn(w)
    const { id } = await joinDemo(p)
    while ((await p.engine.view(id)).status !== "funded") await p.engine.advance(id)
    return { p, id }
  }

  it("refuses actions in the wrong status", async () => {
    const w = new World()
    const { p, id } = await funded(w)
    expect(await code(p.engine.settle(id))).toBe("wrong_status")
    expect(await code(p.engine.report(visitorReport(id, 0)))).toBe("wrong_status")
    await p.engine.declare(id)
    expect(await code(p.engine.declare(id))).toBe("wrong_status")
    expect(await code(p.engine.settle(id))).toBe("wrong_status")
    expect(await code(p.engine.declare(9999))).toBe("not_found")
  }, 60_000)

  it("a report that froze the payment while its answer was lost is told it arrived", async () => {
    const w = new World()
    const base = fakePayments(w)
    // The report lands and freezes the payment, the answer never comes, and by then the contract only says the status moved.
    let visitor = ""
    const lost = { ...base, contract: { ...base.contract, raiseHand: async (p: Parameters<typeof base.contract.raiseHand>[0]) => {
      const r = await base.contract.raiseHand(p)
      return p.report.code === visitor ? base.contract.raiseHand(p) : r
    } } }
    const p = startProcess(w, db.url, { payments: lost })
    open.push(p)
    const { id } = await joinDemo(p)
    visitor = visitorReport(id, 1).code
    while ((await p.engine.view(id)).status !== "funded") await p.engine.advance(id)
    await p.engine.declare(id)
    while ((await p.engine.view(id)).reports < 2) {
      w.clock += 8000
      await p.engine.advance(id)
    }

    const sent = await p.engine.report(visitorReport(id, 1))
    expect(sent.txUrl).toContain(w.eventLog.find((e) => e.code === visitorReport(id, 1).code)!.hash)
    expect(w.payments[0]!.reports).toBe(3)
    // The answer does not wait for the history, which is written right after.
    await expect.poll(async () => (await p.engine.view(id)).history.filter((e) => e.kind === "hand_raised").length).toBe(3)
    const v = await p.engine.view(id)
    expect(v.status).toBe("frozen")
    expect(v.history.filter((e) => e.kind === "frozen")).toHaveLength(1)
  }, 60_000)

  it("a report the network never counted stays refused", async () => {
    const w = new World()
    const base = fakePayments(w)
    const refused = { ...base, contract: { ...base.contract, raiseHand: async () => w.contractError(11, "raise_hand") } }
    const p = startProcess(w, db.url, { payments: refused })
    open.push(p)
    const { id } = await joinDemo(p)
    while ((await p.engine.view(id)).status !== "funded") await p.engine.advance(id)
    await p.engine.declare(id)
    expect(await code(p.engine.report(visitorReport(id, 1)))).toBe("wrong_status")
    expect((await p.engine.view(id)).history.filter((e) => e.kind === "hand_raised")).toHaveLength(0)
  }, 60_000)

  it("a report after the round froze is too late; a report after the wait is too late", async () => {
    const w = new World()
    const { p, id } = await funded(w)
    await p.engine.declare(id)
    w.clock += 8000
    await p.engine.advance(id)
    w.clock += 8000
    await p.engine.advance(id)
    await p.engine.report(visitorReport(id, 1))
    expect((await p.engine.view(id)).status).toBe("frozen")
    expect(await code(p.engine.report({ ...visitorReport(id, 1), code: sha("other") }))).toBe("too_late")

    await p.engine.declare(id)
    w.clock += 200_000
    expect(await code(p.engine.report(visitorReport(id, 2)))).toBe("too_late")
  }, 60_000)

  it("checks the proof on the server before paying for a transaction", async () => {
    const w = new World()
    const { p, id } = await funded(w)
    await p.engine.declare(id)
    const bad = { ...visitorReport(id, 1), proof: { a: "f".repeat(128), b: "0".repeat(256), c: "0".repeat(128) } }
    expect(await code(p.engine.report(bad))).toBe("invalid_proof")
    expect(w.count("raiseHand")).toBe(0)
  }, 60_000)

  it("the contractor settles a frozen payment: wages to the company, the rest to the contractor", async () => {
    const w = new World()
    const { p, id } = await funded(w)
    await p.engine.declare(id)
    for (let i = 0; i < 4; i++) {
      w.clock += 7000
      await p.engine.advance(id)
    }
    await p.engine.report(visitorReport(id, 1))
    await p.engine.settle(id)
    for (let i = 0; i < 10; i++) {
      w.clock += 4000
      await p.engine.advance(id)
    }
    const v = await p.engine.view(id)
    expect(v.status).toBe("settled")
    expect((await paymentRow(p, id)).stage).toBe("done")
    expect(v.history.map((e) => e.kind)).toContain("settled")
    expect(w.balance(FUNDER)).toBe(toStroops("1000"))
  }, 60_000)
})

describe("after the deadline", () => {
  const THIRTY_ONE_MINUTES = 31 * 60_000

  async function drain(p: TestProcess, w: World, id: number) {
    for (let i = 0; i < 40 && (await paymentRow(p, id)).stage !== "done"; i++) {
      await p.engine.advance(id)
      w.clock += 4000
    }
    expect((await paymentRow(p, id)).stage).toBe("done")
  }

  it("a funded payment nobody declared is refunded to the company and the demo USDC goes back to the funder", async () => {
    const w = new World()
    const p = spawn(w)
    const { id } = await joinDemo(p)
    while ((await p.engine.view(id)).status !== "funded") await p.engine.advance(id)
    await p.engine.advance(id)
    expect((await p.engine.view(id)).status).toBe("funded")
    expect(w.count("refund")).toBe(0)

    w.clock += THIRTY_ONE_MINUTES
    await drain(p, w, id)
    const v = await p.engine.view(id)
    expect(v.status).toBe("refunded")
    expect(v.history.map((e) => e.kind)).toEqual(["refunded", "funded", "created"])
    expect(w.count("refund")).toBe(1)
    expect(w.transfers.filter((t) => t.from === COMPANY)).toHaveLength(1)
    expect(w.transfers.filter((t) => t.from === CONTRACTOR)).toHaveLength(0)
    expect(w.balance(FUNDER)).toBe(toStroops("1000"))
    expect(w.balance(COMPANY)).toBe(0n)
  }, 60_000)

  it("returns the money of a demo even when an older database used the same payment id", async () => {
    const w = new World()
    const p = spawn(w)
    const { id } = await joinDemo(p)
    w.memos.set(`${CONTRACTOR}|ret-${id}-k`, "an old return")
    await play(p, w, id)
    await expectDemoPaid(p, w, id)
  }, 60_000)

  it("a frozen payment nobody settled is settled by anyone: wages to the company, the rest to the contractor, all returned", async () => {
    const w = new World()
    const p = spawn(w)
    const { id } = await joinDemo(p)
    while ((await p.engine.view(id)).status !== "funded") await p.engine.advance(id)
    await p.engine.declare(id)
    for (let i = 0; i < 4; i++) {
      w.clock += 7000
      await p.engine.advance(id)
    }
    await p.engine.report(visitorReport(id, 1))
    expect((await p.engine.view(id)).status).toBe("frozen")
    await p.engine.advance(id)
    expect(w.count("settle")).toBe(0)

    w.clock += THIRTY_ONE_MINUTES
    await drain(p, w, id)
    const v = await p.engine.view(id)
    expect(v.status).toBe("settled")
    expect(v.history.map((e) => e.kind)).toContain("settled")
    expect(w.count("settle")).toBe(1)
    expect(w.transfers.filter((t) => t.from === COMPANY).map((t) => t.amount)).toEqual(["70"])
    expect(w.transfers.filter((t) => t.from === CONTRACTOR).map((t) => t.amount)).toEqual(["30"])
    expect(w.balance(FUNDER)).toBe(toStroops("1000"))
  }, 60_000)
})

describe("a payout the receiving account cannot accept", () => {
  it("the payment still ends; nothing is returned until the amount is claimed", async () => {
    const w = new World()
    w.blocked.add(CONTRACTOR)
    const p = spawn(w)
    const { id } = await joinDemo(p)
    await expect(play(p, w, id, 80)).rejects.toThrow("did not finish")
    expect((await p.engine.view(id)).status).toBe("paid")
    expect((await paymentRow(p, id)).stage).not.toBe("done")
    expect(w.transfers.filter((t) => t.from === CONTRACTOR)).toHaveLength(0)
    expect(w.owedBy.get(1)?.contractor).toBe(toStroops("100"))

    w.blocked.delete(CONTRACTOR)
    await play(p, w, id)
    expect(w.owedBy.get(1)?.contractor).toBe(0n)
    expect(w.transfers.filter((t) => t.from === CONTRACTOR)).toHaveLength(1)
    expect(w.balance(FUNDER)).toBe(toStroops("1000"))
  }, 60_000)

  it("a real payment is not nudged while its wallet is owed money", async () => {
    const w = new World()
    w.blocked.add("GWALLETCONTRACTOR")
    const p = spawn(w)
    const made = await p.engine.createPayment({ total: "10", wages: "7", waitSeconds: 60, realPeople: 10 })
    for (const c of made.invitations) await p.engine.useInvitation(c, fakeProofs().newIdentity().commitment)
    const id = made.paymentId
    while ((await paymentRow(p, id)).stage !== "created") await p.engine.advance(id)
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    ;[...w.withdrawals.values()][0]!.status = "SUCCESS"
    w.balances.set(w.mailboxes[0]!, toStroops("10"))
    w.clock += 10_000
    await p.engine.advance(id)
    await p.engine.declare(id)
    for (let i = 0; i < 25; i++) {
      w.clock += 4000
      await p.engine.advance(id)
    }
    expect((await p.engine.view(id)).status).toBe("paid")
    expect(w.nudges).toEqual([])
    w.blocked.clear()
    w.clock += 60_000
    await p.engine.advance(id)
    expect(w.nudges).toEqual(["GWALLETCONTRACTOR"])
  }, 60_000)
})

describe("invitations and the member list", () => {
  it("an invitation works once", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    expect(await p.engine.previewInvitation(demo.invitations[0]!)).toMatchObject({ paymentId: demo.paymentId, members: 22, threshold: 3, used: false })
    const mine = fakeProofs().newIdentity().commitment
    await p.engine.useInvitation(demo.invitations[0]!, mine)
    expect(await code(p.engine.useInvitation(demo.invitations[0]!, fakeProofs().newIdentity().commitment))).toBe("invitation_used")
    expect((await p.engine.previewInvitation(demo.invitations[0]!)).used).toBe(true)
    expect(await code(p.engine.previewInvitation("no-such-code-at-all"))).toBe("not_found")
  })

  it("refuses a place when the list is already closed", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    await p.engine.useInvitation(demo.invitations[0]!, fakeProofs().newIdentity().commitment)
    // An invitation that somehow survived the close.
    await p.database.db.insert(invitations).values({ paymentId: demo.paymentId, codeHash: sha("late-code-123456") })
    expect(await code(p.engine.useInvitation("late-code-123456", fakeProofs().newIdentity().commitment))).toBe("list_closed")
  })

  it("refuses a commitment that is not a valid field element or is already in the list", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    expect(await code(p.engine.useInvitation(demo.invitations[0]!, "f".repeat(64)))).toBe("invalid_input")
    expect(await code(p.engine.useInvitation(demo.invitations[0]!, "0".repeat(64)))).toBe("invalid_input")
    const simulated = (await p.engine.members(demo.paymentId))[0]!
    expect(await code(p.engine.useInvitation(demo.invitations[0]!, simulated))).toBe("invalid_input")
  })

  it("keeps no trace of who joined when, and mixes real and simulated before closing", async () => {
    const w = new World()
    const p = spawn(w)
    const positions = new Set<number>()
    for (let i = 0; i < 12; i++) {
      w.clock += 61_000
      const demo = await p.engine.createDemo({ people: 1 })
      const mine = fakeProofs().newIdentity().commitment
      await p.engine.useInvitation(demo.invitations[0]!, mine)
      const list = await p.engine.members(demo.paymentId)
      expect(list).toHaveLength(22)
      positions.add(list.indexOf(mine))
      // The same order forever.
      expect(await p.engine.members(demo.paymentId)).toEqual(list)
      expect(await p.database.db.select().from(joined).where(eq(joined.paymentId, demo.paymentId))).toHaveLength(0)
    }
    // The visitor is not always last: the order says nothing about arrival.
    expect(positions.size).toBeGreaterThan(3)

    // Only a hash of the code and a flag are stored.
    const rows = await p.database.db.select().from(invitations)
    expect(Object.keys(rows[0]!).sort()).toEqual(["codeHash", "id", "paymentId", "used"])
  }, 60_000)

  it("while the list is open, the list shows how many enrolled without order or who is simulated", async () => {
    const w = new World()
    const p = spawn(w)
    const demo = await p.engine.createDemo({ people: 1 })
    const open = await p.engine.members(demo.paymentId)
    expect(open).toHaveLength(21)
    expect([...open].sort()).toEqual(open)
  })
})

describe("a demo for three phones", () => {
  it("no simulated member raises a hand, and the three people freeze the payment", async () => {
    const w = new World()
    const p = spawn(w)
    const { paymentId: id, invitations: codes } = await p.engine.createDemo({ people: 3 })
    expect(codes).toHaveLength(3)
    expect(await p.engine.view(id)).toMatchObject({ members: 22, simulatedMembers: 19, enrolled: 19 })
    for (const c of codes) await p.engine.useInvitation(c, fakeProofs().newIdentity().commitment)
    await p.engine.advance(id)
    await p.engine.declare(id)
    w.clock += 60_000
    await p.engine.advance(id)
    expect(w.count("raiseHand")).toBe(0)

    for (const who of ["a", "b", "c"]) await p.engine.report({ ...visitorReport(id, 1), code: sha(who) })
    w.clock += 2000
    expect(await p.engine.view(id)).toMatchObject({ status: "frozen", reports: 3 })

    await expect.poll(async () => (await p.engine.hands(id)).hands.length).toBe(3)
    const { hands } = await p.engine.hands(id)
    expect(hands.every((h) => h.round === 1 && h.onNetwork?.sender === "GRELAY")).toBe(true)
    expect(await code(p.engine.hands(999))).toBe("not_found")
  }, 60_000)
})

describe("global limits", () => {
  it("allows 10 new demos a minute and 25 open ones", async () => {
    const w = new World()
    const p = spawn(w)
    const made = []
    for (let i = 0; i < 10; i++) made.push(await p.engine.createDemo({ people: 1 }))
    expect(await code(p.engine.createDemo({ people: 1 }))).toBe("busy")
    w.clock += 61_000
    for (let i = 0; i < 10; i++) await p.engine.createDemo({ people: 1 })
    w.clock += 61_000
    for (let i = 0; i < 5; i++) await p.engine.createDemo({ people: 1 })
    w.clock += 61_000
    expect(await code(p.engine.createDemo({ people: 1 }))).toBe("busy")
  }, 60_000)
})

describe("a real payment", () => {
  async function ready(w: World) {
    const p = spawn(w)
    const made = await p.engine.createPayment({ total: "10", wages: "7", waitSeconds: 60, realPeople: 10 })
    expect(made.invitations).toHaveLength(10)
    for (const c of made.invitations) await p.engine.useInvitation(c, fakeProofs().newIdentity().commitment)
    while ((await paymentRow(p, made.paymentId)).stage !== "created") await p.engine.advance(made.paymentId)
    return { p, id: made.paymentId }
  }

  it("waits for the operator, requests one withdrawal with one saved key, and collects when the money is there", async () => {
    const w = new World()
    const { p, id } = await ready(w)
    expect((await p.engine.view(id)).withdrawal).toBe("none")
    await p.engine.advance(id)
    expect(w.count("requestWithdrawal")).toBe(0)

    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    const row = await paymentRow(p, id)
    expect(w.withdrawalRequests).toEqual([{ key: row.withdrawalKey, walletId: "wallet-company" }])
    expect([...w.withdrawals.values()]).toMatchObject([{ to: row.mailboxAddress, amount: row.total }])
    expect((await p.engine.view(id)).withdrawal).toBe("waiting_approval")
    expect((await p.engine.view(id)).simulatedDeposit).toBe(false)

    // A person approves; the money reaches the mailbox. No webhook arrives: the status is read from Fystack.
    const wd = [...w.withdrawals.values()][0]!
    wd.status = "SUCCESS"
    w.balances.set(w.mailboxes[0]!, toStroops("10"))
    w.clock += 10_000
    await p.engine.advance(id)
    expect((await p.engine.view(id)).status).toBe("funded")
    expect((await p.engine.view(id)).withdrawal).toBe("done")
    expect(w.count("requestWithdrawal")).toBe(1)
    expect(w.count("sendUsdc")).toBe(0)
  }, 60_000)

  it.each(["before", "after"] as const)("a crash %s the withdrawal request reuses the same key and never makes a second withdrawal", async (when) => {
    const w = new World()
    const { p, id } = await ready(w)
    await p.engine.requestDeposit(id)
    w.crashAt = { call: "requestWithdrawal", when, nth: 1 }
    void p.engine.advance(id).catch(() => undefined)
    await w.crashed
    await p.kill()
    w.rearm()

    const again = spawn(w)
    await again.engine.advance(id)
    expect(w.withdrawals.size).toBe(1)
    const key = (await paymentRow(again, id)).withdrawalKey
    expect(new Set(w.withdrawalRequests.map((r) => r.key))).toEqual(new Set([key]))
  }, 60_000)

  it("the intent is saved before the request goes out", async () => {
    const w = new World()
    const { p, id } = await ready(w)
    await p.engine.requestDeposit(id)
    w.crashAt = { call: "requestWithdrawal", when: "before", nth: 1 }
    void p.engine.advance(id).catch(() => undefined)
    await w.crashed
    expect((await stepRow(p, id, "withdrawal"))?.state).toBe("intent")
    expect(await p.database.db.select().from(steps).where(eq(steps.name, "withdrawal"))).toHaveLength(1)
    await p.kill()
  }, 60_000)

  it("pays out to the Fystack wallets and ends with a nudge", async () => {
    const w = new World()
    const { p, id } = await ready(w)
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    ;[...w.withdrawals.values()][0]!.status = "SUCCESS"
    w.balances.set(w.mailboxes[0]!, toStroops("10"))
    w.clock += 10_000
    await p.engine.advance(id)
    await p.engine.declare(id)
    w.clock += 70_000
    for (let i = 0; i < 5; i++) {
      w.clock += 4000
      await p.engine.advance(id)
    }
    expect((await p.engine.view(id)).status).toBe("paid")
    expect(w.nudges).toEqual(["GWALLETCONTRACTOR"])
    expect(w.balance("GWALLETCONTRACTOR")).toBe(toStroops("10"))
    expect(w.transfers.filter((t) => t.from === "GWALLETCONTRACTOR")).toHaveLength(0)
    expect((await paymentRow(p, id)).stage).toBe("done")
  }, 60_000)
})

describe("retrying a failed withdrawal", () => {
  async function requested(w: World) {
    const p = spawn(w)
    const made = await p.engine.createPayment({ total: "10", wages: "7", waitSeconds: 60, realPeople: 10 })
    for (const c of made.invitations) await p.engine.useInvitation(c, fakeProofs().newIdentity().commitment)
    const id = made.paymentId
    while ((await paymentRow(p, id)).stage !== "created") await p.engine.advance(id)
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    return { p, id, first: [...w.withdrawals.values()][0]! }
  }
  const keys = (w: World) => w.withdrawalRequests.map((r) => r.key)

  it.each(["FAILED", "CANCELLED", "DENIED_BY_POLICY"])("%s with the mailbox still short starts a new attempt with a new key; the old one stays recorded", async (status) => {
    const w = new World()
    const { p, id, first } = await requested(w)
    const oldKey = (await paymentRow(p, id)).withdrawalKey
    first.status = status
    await p.engine.requestDeposit(id)
    const mid = await paymentRow(p, id)
    expect(mid.withdrawalKey).not.toBe(oldKey)
    expect(mid.withdrawalId).toBeNull()
    expect(w.withdrawals.size).toBe(1) // the new key is saved; nothing sent yet

    await p.engine.advance(id)
    expect(w.withdrawals.size).toBe(2)
    expect(keys(w)).toEqual([oldKey, mid.withdrawalKey])
    expect((await paymentRow(p, id)).withdrawalAttempt).toBe(1)
    expect((await p.engine.view(id)).withdrawal).toBe("waiting_approval")
    expect(await p.database.db.select().from(withdrawalAttempts)).toEqual([{ paymentId: id, attempt: 0, key: oldKey, withdrawalId: first.id, status }])
    expect((await stepRow(p, id, "withdrawal"))?.state).toBe("done")
    expect((await stepRow(p, id, "withdrawal:1"))?.state).toBe("done")

    // The new attempt can fail and be retried too.
    ;[...w.withdrawals.values()][1]!.status = status
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    expect(w.withdrawals.size).toBe(3)
  }, 60_000)

  it.each(["PENDING_APPROVAL", "PENDING", "FUNDING_GAS", "EXECUTED", "SUCCESS", "SOMETHING_NEW"])("%s never makes a second request", async (status) => {
    const w = new World()
    const { p, id, first } = await requested(w)
    first.status = status
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    expect(w.withdrawalRequests).toHaveLength(1)
    expect(await p.database.db.select().from(withdrawalAttempts)).toHaveLength(0)
  }, 60_000)

  it("a failure never retries when the money is already in the mailbox, or when Fystack cannot be asked", async () => {
    const w = new World()
    const { p, id, first } = await requested(w)
    first.status = "FAILED"
    w.statusFails = true
    await expect(p.engine.requestDeposit(id)).rejects.toThrow()
    w.statusFails = false
    w.balances.set(w.mailboxes[0]!, toStroops("10"))
    await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    expect(w.withdrawalRequests).toHaveLength(1)
    expect(await p.database.db.select().from(withdrawalAttempts)).toHaveLength(0)
  }, 60_000)

  it("a request before the first withdrawal, and the status read right before, change nothing", async () => {
    const w = new World()
    const { p, id } = await requested(w)
    // Fystack says the old one is still waiting, however many times the operator clicks.
    for (let i = 0; i < 3; i++) await p.engine.requestDeposit(id)
    await p.engine.advance(id)
    expect(w.withdrawalRequests).toHaveLength(1)
  }, 60_000)

  it("two retries at the same time start one new attempt", async () => {
    const w = new World()
    const { p, id, first } = await requested(w)
    const other = spawn(w)
    first.status = "FAILED"
    const results = await Promise.all([p.engine.requestDeposit(id), other.engine.requestDeposit(id), p.engine.requestDeposit(id)].map((r) => r.then(() => "ok", (e: Error) => e.message)))
    expect(results).toEqual(["ok", "ok", "ok"])
    await Promise.all([p.engine.advance(id), other.engine.advance(id)])
    expect(w.withdrawals.size).toBe(2)
    expect(w.withdrawalRequests).toHaveLength(2)
    expect((await paymentRow(p, id)).withdrawalAttempt).toBe(1)
    expect(await p.database.db.select().from(withdrawalAttempts)).toHaveLength(1)
  }, 60_000)

  it.each(["before", "after"] as const)("a crash %s the retry's request keeps its saved key and never makes a third withdrawal", async (when) => {
    const w = new World()
    const { p, id, first } = await requested(w)
    first.status = "CANCELLED"
    await p.engine.requestDeposit(id)
    const newKey = (await paymentRow(p, id)).withdrawalKey
    w.crashAt = { call: "requestWithdrawal", when, nth: 2 }
    void p.engine.advance(id).catch(() => undefined)
    await w.crashed
    expect((await stepRow(p, id, "withdrawal:1"))?.state).toBe("intent")
    expect((await paymentRow(p, id)).withdrawalKey).toBe(newKey)
    await p.kill()
    w.rearm()

    const again = spawn(w)
    await again.engine.advance(id)
    expect(w.withdrawals.size).toBe(2)
    expect(new Set(keys(w)).size).toBe(2)
    expect(keys(w).at(-1)).toBe(newKey)
    expect((await stepRow(again, id, "withdrawal:1"))?.state).toBe("done")
  }, 60_000)
})

describe("the Fystack webhook", () => {
  const delivery = (over: Record<string, unknown>) => JSON.stringify({ key: "withdrawal.confirmed:wd-1", ...over })

  async function waitingForMoney(w: World) {
    const p = spawn(w)
    const made = await p.engine.createPayment({ total: "10", wages: "7", waitSeconds: 60, realPeople: 10 })
    for (const c of made.invitations) await p.engine.useInvitation(c, fakeProofs().newIdentity().commitment)
    while ((await paymentRow(p, made.paymentId)).stage !== "created") await p.engine.advance(made.paymentId)
    await p.engine.requestDeposit(made.paymentId)
    await p.engine.advance(made.paymentId)
    return { p, id: made.paymentId }
  }

  it("a delivery is handled once; repeats and forgeries change nothing", async () => {
    const w = new World()
    const { p, id } = await waitingForMoney(w)
    const wd = [...w.withdrawals.values()][0]!
    const good = delivery({ withdrawalId: wd.id })
    expect(await p.engine.webhook(good, {})).toBe(id)
    expect(await p.engine.webhook(good, {})).toBeNull()
    expect(await p.engine.webhook(good, {})).toBeNull()

    await expect(p.engine.webhook(delivery({ forged: true, key: "forged-1", withdrawalId: wd.id }), {})).rejects.toMatchObject({ name: "WebhookError" })
    // The forged one was not even recorded: the real one with that key can still come.
    expect(await p.engine.webhook(delivery({ key: "forged-1", withdrawalId: wd.id }), {})).toBe(id)
  }, 60_000)

  it("a delivery about something we do not know is ignored", async () => {
    const w = new World()
    const { p } = await waitingForMoney(w)
    expect(await p.engine.webhook(delivery({ key: "other-1", withdrawalId: "not-ours" }), {})).toBeNull()
  }, 60_000)
})
