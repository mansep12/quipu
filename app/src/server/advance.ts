import { and, count, eq, max } from "drizzle-orm"
import { ContractError, toStroops, fromStroops } from "@levanta/payments"
import { events, payments as paymentsTable, simulatedMembers } from "../db/schema"
import type { ChainReader } from "./chain-reader"
import { DEMO, REAL_DEADLINE_SECONDS, WITHDRAWAL_FAILED } from "./constants"
import { decryptSecret, encryptSecret } from "./crypto"
import { withAccountLock, withCreateLock, withFunderLock, withPaymentLock } from "./locks"
import type { StepRunner, StepResult, StepSpec } from "./steps"
import type { Deps } from "./types"

export interface Ctx extends Deps {
  chain: ChainReader
  runner: StepRunner
}

type Payment = typeof paymentsTable.$inferSelect
type Tick = { again: true } | { again: false; wakeAt: number | null }

const again: Tick = { again: true }
const wait = (wakeAt: number | null): Tick => ({ again: false, wakeAt })
const POLL_WITHDRAWAL_MS = 5000
/** The ledger clock can trail ours by a few seconds. */
const LEDGER_SLACK_MS = 6000
const HAND_LEAD_MS = 6000
const RETRY_CLAIM_MS = 30_000

/** True when the contract rejected the call with one of these errors. */
const is = (e: unknown, ...names: string[]) => e instanceof ContractError && names.includes(e.codeName)

export function createAdvance(ctx: Ctx) {
  const { database, cfg, payments, classic, proofs, chain, runner, now } = ctx
  const { db, sql } = database
  /** Only for transactions the funder account itself sends. The mailbox pays for its own payment until it is locked, and calls anyone may make go through Channels. */
  const funder = <T>(fn: () => Promise<T>) => withFunderLock(sql, fn)
  const mailboxSecret = (p: Payment) => decryptSecret(cfg.mailboxKeySource, p.id, p.mailboxSecretEnc!)

  const load = async (id: number) => (await db.select().from(paymentsTable).where(eq(paymentsTable.id, id))).at(0)
  const patch = (id: number, set: Partial<typeof paymentsTable.$inferInsert>) => db.update(paymentsTable).set(set).where(eq(paymentsTable.id, id))

  /** Runs a step and forgets the cached contract state, which the step probably changed. */
  async function step(p: Payment, name: string, spec: StepSpec): Promise<StepResult> {
    const r = await runner.run(p.id, name, spec)
    if (p.contractPaymentId) chain.forget(p.contractPaymentId)
    return r
  }
  const next = (r: StepResult): Tick => (r.done ? again : wait(r.wakeAt))

  /** First contract id after the last one this app knows, so a lost answer can be found again. */
  async function firstUnknown(column: typeof paymentsTable.contractGroupId | typeof paymentsTable.contractPaymentId): Promise<number> {
    const [row] = await db.select({ top: max(column) }).from(paymentsTable)
    return (row?.top ?? 0) + 1
  }

  async function findGroup(root: string): Promise<number | null> {
    for (let id = await firstUnknown(paymentsTable.contractGroupId), n = 0; n < 50; id++, n++) {
      try {
        if ((await payments.contract.getGroup(id)).root === root) return id
      } catch (e) {
        if (is(e, "NotFound")) return null
        throw e
      }
    }
    return null
  }

  /** `everything`: look from the first payment, for a mailbox the contract already knows. */
  async function findPayment(mailbox: string, everything = false): Promise<number | null> {
    for (let id = everything ? 1 : await firstUnknown(paymentsTable.contractPaymentId), n = 0; n < 1000; id++, n++) {
      try {
        if ((await payments.contract.getPayment(id)).mailbox === mailbox) return id
      } catch (e) {
        if (is(e, "NotFound")) return null
        throw e
      }
    }
    return null
  }

  async function prepare(p: Payment): Promise<Tick> {
    const mailboxAddress = p.mailboxAddress!
    const demo = p.kind === "demo"

    if (!p.companyPayout || !p.contractorPayout) {
      const [companyPayout, contractorPayout] = demo
        ? [cfg.demoCompanyPublic, cfg.demoContractorPublic]
        : [await payments.walletAddress(cfg.companyWalletId), await payments.walletAddress(cfg.contractorWalletId)]
      await patch(p.id, { companyPayout, contractorPayout })
      return again
    }

    if (!p.contractGroupId) {
      const root = proofs.groupRoot(p.memberList!)
      return next(
        await step(p, "group", {
          windowed: true,
          check: async () => {
            const group = await findGroup(root)
            return group ? { txHash: null, data: { group } } : null
          },
          run: async () => {
            const r = await withCreateLock(sql, "group", () =>
              payments.contract.createGroup({
                companySecret: cfg.demoCompanySecret,
                contractor: cfg.demoContractorPublic,
                companyPayout: p.companyPayout!,
                contractorPayout: p.contractorPayout!,
                root,
                members: p.members,
                threshold: p.threshold,
                payerSecret: mailboxSecret(p),
              }),
            )
            return { txHash: r.hash, data: { group: r.value } }
          },
          settle: async (tx, o) => void (await tx.update(paymentsTable).set({ contractGroupId: o.data!.group as number }).where(eq(paymentsTable.id, p.id))),
        }),
      )
    }
    const groupId = p.contractGroupId

    const approved = await step(p, "approve", {
      check: async () => ((await chain.group(groupId)).approved ? { txHash: null } : null),
      run: async () => {
        try {
          const args = { contractorSecret: cfg.demoContractorSecret, group: groupId, root: proofs.groupRoot(p.memberList!), threshold: p.threshold, contractorPayout: p.contractorPayout!, payerSecret: mailboxSecret(p) }
          const r = await payments.contract.approveGroup(args)
          return { txHash: r.hash }
        } catch (e) {
          if (is(e, "AlreadyApproved")) return { txHash: null }
          throw e
        }
      },
    })
    if (!approved.done) return wait(approved.wakeAt)

    if (!p.deadline) {
      await patch(p.id, { deadline: Math.floor(now() / 1000) + (demo ? DEMO.deadlineSeconds : REAL_DEADLINE_SECONDS + p.waitSeconds) })
      return again
    }
    const deadline = p.deadline

    if (!p.contractPaymentId) {
      const created = (paymentId: number) => ({ txHash: null as string | null, data: { payment: paymentId } })
      return next(
        await step(p, "payment", {
          windowed: true,
          check: async () => {
            const id = await findPayment(mailboxAddress)
            return id ? created(id) : null
          },
          run: async () => {
            try {
              const r = await withCreateLock(sql, "payment", () =>
                payments.contract.createPayment({
                  companySecret: cfg.demoCompanySecret,
                  mailboxSecret: mailboxSecret(p),
                  group: groupId,
                  total: p.total,
                  wages: p.wages,
                  wait: p.waitSeconds,
                  deadline,
                }),
              )
              return { txHash: r.hash, data: { payment: r.value } }
            } catch (e) {
              // The mailbox is already used: an earlier attempt landed and its answer was lost.
              const id = is(e, "MailboxUsed") ? await findPayment(mailboxAddress, true) : null
              if (id) return created(id)
              throw e
            }
          },
          events: () => [{ kind: "created" }],
          settle: async (tx, o) => void (await tx.update(paymentsTable).set({ contractPaymentId: o.data!.payment as number }).where(eq(paymentsTable.id, p.id))),
        }),
      )
    }

    // The mailbox secret is needed only until lockMailbox succeeds.
    return next(
      await step(p, "lock", {
        run: async () => {
          await payments.lockMailbox(mailboxSecret(p))
          return { txHash: null }
        },
        settle: async (tx) => void (await tx.update(paymentsTable).set({ mailboxSecretEnc: null, stage: "created" }).where(eq(paymentsTable.id, p.id))),
      }),
    )
  }

  const withdrawalFinal = (status: string | null) => status === "SUCCESS" || (status !== null && WITHDRAWAL_FAILED.includes(status))

  /** Stage created: get the money into the mailbox and collect it. */
  async function deposit(p: Payment): Promise<Tick> {
    const cid = p.contractPaymentId!
    const mailbox = p.mailboxAddress!
    const cp = await chain.payment(cid)

    if (cp.status === "Created") {
      if (p.kind === "demo") {
        const sent = await step(p, "deposit", {
          windowed: true,
          check: async () => {
            const hash = await classic.findByMemo(mailbox, `dep-${p.id}`)
            if (hash) return { txHash: hash }
            return toStroops(await classic.usdcBalance(mailbox)) >= toStroops(p.total) ? { txHash: null } : null
          },
          run: async () => ({ txHash: await funder(() => depositFromFunder(p)) }),
        })
        if (!sent.done) return wait(sent.wakeAt)
      } else {
        if (!p.depositRequested) return wait(null)
        const requested = await step(p, p.withdrawalAttempt ? `withdrawal:${p.withdrawalAttempt}` : "withdrawal", {
          run: async () => {
            const w = await payments.requestWithdrawal({ walletId: cfg.companyWalletId, to: mailbox, amount: p.total, idempotencyKey: p.withdrawalKey })
            return { txHash: null, data: { id: w.id, status: w.status } }
          },
          settle: async (tx, o) => void (await tx.update(paymentsTable).set({ withdrawalId: o.data!.id as string, withdrawalStatus: o.data!.status as string, withdrawalCheckedAt: new Date(now()) }).where(eq(paymentsTable.id, p.id))),
        })
        if (!requested.done) return wait(requested.wakeAt)

        const fresh = (await load(p.id))!
        const checkedAt = fresh.withdrawalCheckedAt?.getTime() ?? 0
        if (fresh.withdrawalId && !withdrawalFinal(fresh.withdrawalStatus) && now() - checkedAt >= POLL_WITHDRAWAL_MS) {
          // The webhook may not have arrived: ask Fystack.
          const w = await payments.withdrawalStatus(cfg.companyWalletId, fresh.withdrawalId)
          await patch(p.id, { withdrawalStatus: w.status, withdrawalCheckedAt: new Date(now()) })
        }
        if (toStroops(await classic.usdcBalance(mailbox)) < toStroops(p.total)) {
          const after = (await load(p.id))!
          return wait(withdrawalFinal(after.withdrawalStatus) ? null : now() + POLL_WITHDRAWAL_MS)
        }
      }
    }

    return next(
      await step(p, "collect", {
        check: async () => ((await chain.payment(cid, 0)).status !== "Created" ? { txHash: null } : null),
        run: async () => ({ txHash: (await payments.contract.collect(cid)).hash }),
        events: () => [{ kind: "funded" }],
        settle: async (tx) => void (await tx.update(paymentsTable).set({ stage: "live" }).where(eq(paymentsTable.id, p.id))),
      }),
    )
  }

  /** Top up the funder when it holds less than the deposit, then send it. */
  async function depositFromFunder(p: Payment): Promise<string> {
    const have = toStroops(await payments.funderUsdc())
    const need = toStroops(p.total)
    if (have < need) {
      const missing = Number(fromStroops(need - have))
      await payments.acquireUsdc(String(Math.ceil(missing) + 10))
    }
    return classic.sendUsdc({ fromSecret: cfg.funderSecret, to: p.mailboxAddress!, amount: p.total, memo: `dep-${p.id}` })
  }

  /** Simulated members raise the hands the real people cannot (two with one visitor, none with three) in round 1, about 7 and 13 seconds after the declaration. */
  async function simulatedHands(p: Payment, cp: Awaited<ReturnType<ChainReader["payment"]>>): Promise<Tick> {
    const cid = p.contractPaymentId!
    const declaredAt = (cp.waitEnds - cp.wait) * 1000
    const [sim] = await db.select({ n: count() }).from(simulatedMembers).where(eq(simulatedMembers.paymentId, p.id))
    const missing = Math.max(0, p.threshold - (p.members - (sim?.n ?? 0)))
    for (const [slot, after] of DEMO.handsAfterSeconds.slice(0, missing).entries()) {
      const name = `hand:${cp.round}:${slot}`
      if ((await runner.get(p.id, name))?.state === "done") continue
      // Start early by what a proof and a transaction take, so the hand lands near its time.
      const due = declaredAt + after * 1000 - HAND_LEAD_MS
      if (now() < due) return wait(due)
      const [member] = await db.select().from(simulatedMembers).where(and(eq(simulatedMembers.paymentId, p.id), eq(simulatedMembers.slot, slot)))
      if (!member) continue
      return next(
        await step(p, name, {
          run: async () => {
            const topic = await chain.topic(cid, cp.round)
            const report = await proofs.makeReport({ secret: member.secret, commitments: p.memberList!, topic })
            try {
              const r = await payments.contract.raiseHand({ payment: cid, report })
              return { txHash: r.hash, data: { reports: r.value } }
            } catch (e) {
              // Counted already, or the round ended first (the visitor's report froze it): nothing left to do.
              if (is(e, "AlreadyReported", "TooLate", "BadStatus")) return { txHash: null, data: { skipped: true } }
              throw e
            }
          },
          events: (o) => (o.data?.skipped ? [] : [{ kind: "hand_raised", round: cp.round }, ...(Number(o.data?.reports ?? 0) >= p.threshold ? [{ kind: "frozen" as const, round: cp.round }] : [])]),
        }),
      )
    }
    return wait(null)
  }

  /** What each payout account received, which a demo returns to the funder. */
  function payouts(p: Payment, status: string): { who: "company" | "contractor"; amount: string }[] {
    const total = toStroops(p.total)
    const wages = toStroops(p.wages)
    const rows =
      status === "Paid"
        ? [{ who: "contractor" as const, amount: total }]
        : status === "Settled"
          ? [
              { who: "company" as const, amount: wages },
              { who: "contractor" as const, amount: total - wages },
            ]
          : [{ who: "company" as const, amount: total }]
    return rows.filter((r) => r.amount > 0n).map((r) => ({ who: r.who, amount: fromStroops(r.amount) }))
  }

  async function finish(p: Payment, status: "Paid" | "Settled" | "Refunded"): Promise<Tick> {
    const cid = p.contractPaymentId!
    const kind = status === "Paid" ? "paid" : status === "Settled" ? "settled" : "refunded"
    const known = await db.select({ id: events.id }).from(events).where(and(eq(events.paymentId, p.id), eq(events.kind, kind)))
    // Somebody else made the call: the state is on the network, only the link is unknown.
    if (known.length === 0) await db.insert(events).values({ paymentId: p.id, kind, txHash: null })

    // An account that cannot receive does not stop the payment: the amount stays owed until it is claimed.
    let debt = await payments.contract.owed(cid)
    if (toStroops(debt.company) > 0n || toStroops(debt.contractor) > 0n) {
      const done = (await runner.done(p.id, "claim:")).length
      const r = await step(p, `claim:${done}`, {
        run: async () => {
          try {
            const c = await payments.contract.claim(cid)
            return { txHash: c.hash, data: { amount: c.value } }
          } catch (e) {
            if (is(e, "NothingOwed")) return { txHash: null }
            throw e
          }
        },
      })
      if (!r.done) return wait(r.wakeAt)
      debt = await payments.contract.owed(cid)
    }

    let waiting = false
    for (const out of payouts(p, status)) {
      // Only what has arrived is returned or nudged.
      if (toStroops(debt[out.who]) > 0n) {
        waiting = true
        continue
      }
      const source = out.who === "company" ? cfg.demoCompanySecret : cfg.demoContractorSecret
      const sourcePublic = out.who === "company" ? cfg.demoCompanyPublic : cfg.demoContractorPublic
      // Named after the mailbox, which is new for every payment. Payment ids start again with a new database, and
      // the network still shows the returns of the old one.
      const memo = `ret-${p.mailboxAddress!.slice(1, 13)}-${out.who === "company" ? "c" : "k"}`
      const r =
        p.kind === "demo"
          ? await step(p, `return:${out.who}`, {
              windowed: true,
              check: async () => {
                const hash = await classic.findByMemo(sourcePublic, memo)
                return hash ? { txHash: hash } : null
              },
              run: async () => ({ txHash: await withAccountLock(sql, sourcePublic, () => classic.sendUsdc({ fromSecret: source, to: cfg.funderPublic, amount: out.amount, memo })) }),
            })
          : await step(p, `nudge:${out.who}`, {
              run: async () => ({ txHash: await funder(() => payments.nudge(out.who === "company" ? p.companyPayout! : p.contractorPayout!)) }),
            })
      if (!r.done) return wait(r.wakeAt)
    }
    if (waiting) return wait(now() + RETRY_CLAIM_MS)
    await patch(p.id, { stage: "done" })
    return wait(null)
  }

  /**
   * A hand raised while its request was dying is on the contract but not in the history.
   * The contract's own events give the transaction, with nothing about who sent it.
   */
  async function reconcileHands(p: Payment, cp: Awaited<ReturnType<ChainReader["payment"]>>) {
    if (cp.round === 0 || (cp.status !== "Waiting" && cp.status !== "Frozen")) return
    const cid = p.contractPaymentId!
    const rows = await db.select().from(events).where(and(eq(events.paymentId, p.id), eq(events.round, cp.round)))
    const hands = rows.filter((e) => e.kind === "hand_raised")
    const needFrozen = cp.status === "Frozen" && !rows.some((e) => e.kind === "frozen")
    if (hands.length >= cp.reports && !needFrozen) return

    const have = new Set(rows.map((e) => e.txHash).filter((h) => h !== null))
    const hashes = (await classic.eventTxs("hand_raised", cid)).filter((h) => !have.has(h)).slice(-(cp.reports - hands.length))
    const values: (typeof events.$inferInsert)[] = []
    for (let i = hands.length; i < cp.reports; i++) values.push({ paymentId: p.id, kind: "hand_raised", round: cp.round, txHash: hashes[i - hands.length] ?? null })
    if (needFrozen) values.push({ paymentId: p.id, kind: "frozen", round: cp.round, txHash: (await classic.eventTxs("frozen", cid)).at(-1) ?? hashes.at(-1) ?? null })
    if (values.length) await db.insert(events).values(values)
  }

  async function live(p: Payment): Promise<Tick> {
    const cid = p.contractPaymentId!
    const cp = await chain.payment(cid)
    const nowMs = now()
    const deadlineMs = cp.deadline * 1000

    // A declaration or settlement that landed while its request was dying still belongs in the history.
    for (const row of await runner.pending(p.id)) {
      const round = Number(/^declare:(\d+)$/.exec(row.name)?.[1])
      const landed = row.name === "settle" ? cp.status === "Settled" : round > 0 && cp.round >= round
      if (!landed) continue
      await step(p, row.name, { check: async () => ({ txHash: null }), run: async () => ({ txHash: null }), events: () => [row.name === "settle" ? { kind: "settled" as const } : { kind: "declared" as const, round }] })
      return again
    }

    await reconcileHands(p, cp)

    switch (cp.status) {
      case "Funded":
        if (nowMs <= deadlineMs + LEDGER_SLACK_MS) return wait(deadlineMs + LEDGER_SLACK_MS)
        return next(
          await step(p, "refund", {
            check: async () => ((await chain.payment(cid, 0)).status === "Refunded" ? { txHash: null } : null),
            run: async () => ({ txHash: (await payments.contract.refund(cid)).hash }),
            events: () => [{ kind: "refunded" }],
          }),
        )

      case "Waiting": {
        const releaseAt = cp.waitEnds * 1000 + LEDGER_SLACK_MS
        let wake: number | null = releaseAt
        if (p.kind === "demo" && cp.round === 1) {
          const hands = await simulatedHands(p, cp)
          if (hands.again) return again
          if (hands.wakeAt !== null) wake = Math.min(wake, hands.wakeAt)
        }
        if (nowMs < releaseAt) return wait(wake)
        return next(
          await step(p, `release:${cp.round}`, {
            check: async () => ((await chain.payment(cid, 0)).status === "Paid" ? { txHash: null } : null),
            run: async () => ({ txHash: (await payments.contract.release(cid)).hash }),
            events: () => [{ kind: "paid", round: cp.round }],
          }),
        )
      }

      case "Frozen":
        // The contractor settles; after the deadline anybody may.
        if (nowMs <= deadlineMs + LEDGER_SLACK_MS) return wait(deadlineMs + LEDGER_SLACK_MS)
        return next(
          await step(p, "settle:late", {
            check: async () => ((await chain.payment(cid, 0)).status === "Settled" ? { txHash: null } : null),
            run: async () => ({ txHash: (await payments.contract.settle({ payment: cid })).hash }),
            events: () => [{ kind: "settled" }],
          }),
        )

      case "Paid":
      case "Settled":
      case "Refunded":
        return finish(p, cp.status)

      case "Created":
        await patch(p.id, { stage: "created" })
        return again
    }
  }

  async function tick(id: number): Promise<Tick> {
    const p = await load(id)
    if (!p || p.stage === "done") return wait(null)

    if (!p.mailboxAddress) {
      let secret = ""
      return next(
        await step(p, "mailbox", {
          run: async () => {
            const m = await funder(() => payments.createMailbox())
            secret = m.secret
            return { txHash: null, data: { address: m.address } }
          },
          settle: async (tx, o) => void (await tx.update(paymentsTable).set({ mailboxAddress: o.data!.address as string, mailboxSecretEnc: encryptSecret(cfg.mailboxKeySource, p.id, secret) }).where(eq(paymentsTable.id, p.id))),
        }),
      )
    }
    if (!p.memberList) return wait(null)

    if (p.stage === "preparing") return prepare(p)
    if (p.stage === "created") return deposit(p)
    return live(p)
  }

  /** Runs everything that can run now. Returns when the payment must wait for time or for somebody else. */
  async function advance(id: number): Promise<{ busy: true } | { busy: false; wakeAt: number | null }> {
    const r = await withPaymentLock(sql, id, async () => {
      for (let i = 0; i < 80; i++) {
        const t = await tick(id)
        if (!t.again) return t.wakeAt
      }
      return now() + 1000
    })
    return r.locked ? { busy: false, wakeAt: r.value } : { busy: true }
  }

  return { advance }
}
