import { createHash, randomBytes } from "node:crypto"
import { ContractError, WebhookError } from "@levanta/payments"
import type { GroupView, PaymentView as ChainPayment } from "@levanta/payments"
import { eq } from "drizzle-orm"
import { connect, migrateDatabase, type Database } from "../../src/db/client"
import { payments as paymentsTable, steps } from "../../src/db/schema"
import type { ServerConfig } from "../../src/server/config"
import { createEngine } from "../../src/server/engine"
import { toStroops, fromStroops } from "@levanta/payments"
import type { ClassicLike, Deps, PaymentsLike, ProofsLike } from "../../src/server/types"

const sha = (s: string) => createHash("sha256").update(s).digest("hex")
const rand = (n = 32) => randomBytes(n).toString("hex")

export const FUNDER = "GFUNDER000000000000000000000000000000000000000000000000"
export const COMPANY = "GDEMOCOMPANY0000000000000000000000000000000000000000000"
export const CONTRACTOR = "GDEMOCONTRACTOR00000000000000000000000000000000000000"

export const testConfig: ServerConfig = {
  databaseUrl: "",
  contractId: "CFAKECONTRACT",
  usdcIssuer: "GISSUER",
  horizonUrl: "http://horizon.invalid",
  rpcUrl: "http://rpc.invalid",
  networkPassphrase: "test",
  funderSecret: "SFUNDER",
  funderPublic: FUNDER,
  demoCompanySecret: "SCOMPANY",
  demoContractorSecret: "SCONTRACTOR",
  demoCompanyPublic: COMPANY,
  demoContractorPublic: CONTRACTOR,
  companyWalletId: "wallet-company",
  contractorWalletId: "wallet-contractor",
  operatorToken: "operator-token-for-tests",
  cronSecret: "cron-secret-for-tests",
  mailboxKeySource: "mailbox-key-for-tests",
  artifactsDir: "",
  secureCookies: false,
}

export interface CrashPoint {
  call: string
  when: "before" | "after"
  /** Which occurrence of the call, counting from 1. */
  nth: number
}

interface Group extends GroupView {
  id: number
}
interface ContractPayment extends ChainPayment {
  id: number
  codes: Set<string>
  threshold: number
}

/** The network, as far as the server can see it. One world is shared by every "process" of a test. */
export class World {
  clock = 1_800_000_000_000
  groups: Group[] = []
  payments: ContractPayment[] = []
  balances = new Map<string, bigint>([[FUNDER, toStroops("1000")]])
  memos = new Map<string, string>()
  transfers: { from: string; to: string; amount: string; memo: string }[] = []
  withdrawals = new Map<string, { id: string; status: string; to: string; amount: string }>()
  withdrawalRequests: { key: string; walletId: string }[] = []
  nudges: string[] = []
  /** Fystack cannot be reached for a status. */
  statusFails = false
  mailboxes: string[] = []
  locked = new Set<string>()
  calls: string[] = []
  hashes = 0
  webhookKeys: string[] = []
  eventLog: { name: string; payment: number; hash: string }[] = []
  /** Accounts that cannot receive USDC: what is sent to them stays owed. */
  blocked = new Set<string>()
  owedBy = new Map<number, { company: bigint; contractor: bigint }>()
  crashAt: CrashPoint | null = null
  crashed: Promise<void>
  private fire!: () => void
  private counts = new Map<string, number>()

  constructor() {
    this.crashed = new Promise((r) => (this.fire = r))
  }

  get nowSec() {
    return Math.floor(this.clock / 1000)
  }
  hash = () => sha(`tx${++this.hashes}`)
  balance = (a: string) => this.balances.get(a) ?? 0n
  count = (call: string) => this.calls.filter((c) => c === call).length

  /** Every effect goes through here, so a test can kill the process right before or right after it. */
  async effect<T>(call: string, apply: () => T): Promise<T> {
    const n = (this.counts.get(call) ?? 0) + 1
    this.counts.set(call, n)
    const c = this.crashAt
    const crash = c && c.call === call && c.nth === n
    if (crash && c.when === "before") return this.die()
    this.calls.push(call)
    const result = apply()
    if (crash && c.when === "after") return this.die()
    return result
  }
  private die(): Promise<never> {
    this.fire()
    return new Promise(() => undefined)
  }
  rearm() {
    this.crashAt = null
    this.crashed = new Promise((r) => (this.fire = r))
  }

  contractError(code: number, fn: string): never {
    throw new ContractError(code, fn)
  }
  payment(id: number): ContractPayment {
    const p = this.payments.find((x) => x.id === id)
    if (!p) this.contractError(1, "get_payment")
    return p
  }
  move(from: string, to: string, amount: bigint) {
    this.balances.set(from, this.balance(from) - amount)
    this.balances.set(to, this.balance(to) + amount)
  }
  pay(p: ContractPayment, to: "company" | "contractor", amount: bigint) {
    const g = this.groups.find((x) => x.id === p.group)!
    const address = to === "company" ? g.companyPayout : g.contractorPayout
    if (this.blocked.has(address)) {
      const o = this.owedBy.get(p.id) ?? { company: 0n, contractor: 0n }
      o[to] += amount
      this.owedBy.set(p.id, o)
    } else this.balances.set(address, this.balance(address) + amount)
  }
}

export function fakePayments(w: World): PaymentsLike {
  const result = <T>(value: T) => ({ hash: w.hash(), value })
  return {
    txUrl: (hash: string) => `https://explorer.test/tx/${hash}`,
    funderUsdc: async () => fromStroops(w.balance(FUNDER)),
    acquireUsdc: async (amount: string) => w.effect("acquireUsdc", () => {
      w.balances.set(FUNDER, w.balance(FUNDER) + toStroops(amount))
      return { hash: w.hash(), balance: fromStroops(w.balance(FUNDER)) }
    }),
    createMailbox: async () =>
      w.effect("createMailbox", () => {
        const address = `GMAILBOX${w.mailboxes.length}${rand(8)}`.toUpperCase().padEnd(56, "0")
        w.mailboxes.push(address)
        return { address, secret: `S${address}` }
      }),
    lockMailbox: async (secret: string) => w.effect("lockMailbox", () => void w.locked.add(secret)),
    nudge: async (address: string) =>
      w.effect("nudge", () => {
        w.nudges.push(address)
        return w.hash()
      }),
    walletAddress: async (walletId: string) => (walletId === "wallet-company" ? "GWALLETCOMPANY" : "GWALLETCONTRACTOR"),
    requestWithdrawal: async (p: { walletId: string; to: string; amount: string; idempotencyKey: string }) =>
      w.effect("requestWithdrawal", () => {
        w.withdrawalRequests.push({ key: p.idempotencyKey, walletId: p.walletId })
        const known = w.withdrawals.get(p.idempotencyKey)
        if (known) return { id: known.id, status: known.status }
        const created = { id: `wd-${w.withdrawals.size + 1}`, status: "PENDING_APPROVAL", to: p.to, amount: p.amount }
        w.withdrawals.set(p.idempotencyKey, created)
        return { id: created.id, status: created.status }
      }),
    withdrawalStatus: async (_wallet: string, id: string) => {
      if (w.statusFails) throw new Error("fystack down")
      const found = [...w.withdrawals.values()].find((x) => x.id === id)
      return { status: found?.status ?? "FAILED" }
    },
    verifyWebhook: async (raw: string) => {
      const body = JSON.parse(raw) as { forged?: boolean; key: string; withdrawalId?: string; to?: string }
      if (body.forged) throw new WebhookError("bad signature")
      return { key: body.key, type: "withdrawal.confirmed", resourceId: "r", withdrawalId: body.withdrawalId, to: body.to, payload: {} }
    },
    contract: {
      getGroup: async (id: number) => {
        const g = w.groups.find((x) => x.id === id)
        if (!g) w.contractError(1, "get_group")
        return { ...g }
      },
      getPayment: async (id: number) => {
        const { codes, threshold, id: ignored, ...view } = w.payment(id)
        return { ...view, ...(codes && threshold && ignored ? {} : {}) }
      },
      topic: async (id: number) => sha(`topic:${id}:${w.payment(id).round}`),
      createGroup: async (p: { companySecret: string; contractor: string; companyPayout: string; contractorPayout: string; root: string; members: number; threshold: number }) =>
        w.effect("createGroup", () => {
          const id = w.groups.length + 1
          w.groups.push({ id, company: COMPANY, contractor: p.contractor, token: "usdc", companyPayout: p.companyPayout, contractorPayout: p.contractorPayout, root: p.root, members: p.members, threshold: p.threshold, approved: false })
          return result(id)
        }),
      approveGroup: async (p: { group: number }) =>
        w.effect("approveGroup", () => {
          const g = w.groups.find((x) => x.id === p.group)!
          if (g.approved) w.contractError(6, "approve_group")
          g.approved = true
          return result(undefined)
        }),
      createPayment: async (p: { mailboxSecret: string; group: number; total: string; wages: string; wait: number; deadline: number }) =>
        w.effect("createPayment", () => {
          const mailbox = p.mailboxSecret.slice(1)
          if (w.payments.some((x) => x.mailbox === mailbox)) w.contractError(10, "create_payment")
          const g = w.groups.find((x) => x.id === p.group)!
          const id = w.payments.length + 1
          w.payments.push({ id, group: p.group, total: p.total, wages: p.wages, mailbox, wait: p.wait, deadline: p.deadline, round: 0, reports: 0, waitEnds: 0, status: "Created", codes: new Set(), threshold: g.threshold })
          return result(id)
        }),
      declare: async (p: { payment: number }) =>
        w.effect("declare", () => {
          const x = w.payment(p.payment)
          if ((x.status !== "Funded" && x.status !== "Frozen") || x.round >= 3) w.contractError(11, "declare")
          x.round += 1
          x.reports = 0
          x.waitEnds = w.nowSec + x.wait
          x.status = "Waiting"
          return result(undefined)
        }),
      collect: async (id: number) =>
        w.effect("collect", () => {
          const x = w.payment(id)
          if (x.status !== "Created") w.contractError(11, "collect")
          if (w.nowSec + x.wait > x.deadline) w.contractError(13, "collect")
          if (w.balance(x.mailbox) < toStroops(x.total)) w.contractError(15, "collect")
          w.move(x.mailbox, "contract", toStroops(x.total))
          x.status = "Funded"
          return result(undefined)
        }),
      raiseHand: async (p: { payment: number; report: { code: string } }) =>
        w.effect("raiseHand", () => {
          const x = w.payment(p.payment)
          if (x.status !== "Waiting") w.contractError(11, "raise_hand")
          if (w.nowSec > x.waitEnds) w.contractError(13, "raise_hand")
          const key = `${x.round}:${p.report.code}`
          if (x.codes.has(key)) w.contractError(16, "raise_hand")
          x.codes.add(key)
          x.reports += 1
          const r = result(x.reports)
          w.eventLog.push({ name: "hand_raised", payment: x.id, hash: r.hash })
          if (x.reports >= x.threshold) {
            x.status = "Frozen"
            w.eventLog.push({ name: "frozen", payment: x.id, hash: r.hash })
          }
          return r
        }),
      release: async (id: number) =>
        w.effect("release", () => {
          const x = w.payment(id)
          if (x.status !== "Waiting") w.contractError(11, "release")
          if (w.nowSec <= x.waitEnds) w.contractError(12, "release")
          x.status = "Paid"
          w.pay(x, "contractor", toStroops(x.total))
          return result(undefined)
        }),
      settle: async (p: { payment: number }) =>
        w.effect("settle", () => {
          const x = w.payment(p.payment)
          if (x.status !== "Frozen") w.contractError(11, "settle")
          x.status = "Settled"
          w.pay(x, "company", toStroops(x.wages))
          w.pay(x, "contractor", toStroops(x.total) - toStroops(x.wages))
          return result(undefined)
        }),
      owed: async (id: number) => {
        const o = w.owedBy.get(id) ?? { company: 0n, contractor: 0n }
        return { company: fromStroops(o.company), contractor: fromStroops(o.contractor) }
      },
      claim: async (id: number) =>
        w.effect("claim", () => {
          const x = w.payment(id)
          const g = w.groups.find((y) => y.id === x.group)!
          const o = w.owedBy.get(id) ?? { company: 0n, contractor: 0n }
          let paid = 0n
          for (const [who, address] of [["company", g.companyPayout], ["contractor", g.contractorPayout]] as const) {
            if (o[who] > 0n && !w.blocked.has(address)) {
              w.balances.set(address, w.balance(address) + o[who])
              paid += o[who]
              o[who] = 0n
            }
          }
          if (paid === 0n && o.company === 0n && o.contractor === 0n) w.contractError(20, "claim")
          return result(fromStroops(paid))
        }),
      refund: async (id: number) =>
        w.effect("refund", () => {
          const x = w.payment(id)
          if (x.status !== "Funded") w.contractError(11, "refund")
          if (w.nowSec <= x.deadline) w.contractError(12, "refund")
          x.status = "Refunded"
          w.pay(x, "company", toStroops(x.total))
          return result(undefined)
        }),
    },
  } as unknown as PaymentsLike
}

export function fakeClassic(w: World): ClassicLike {
  return {
    usdcBalance: async (a) => fromStroops(w.balance(a)),
    sendUsdc: async ({ fromSecret, to, amount, memo }) =>
      w.effect("sendUsdc", () => {
        const from = fromSecret === "SFUNDER" ? FUNDER : fromSecret === "SCOMPANY" ? COMPANY : CONTRACTOR
        if (w.balance(from) < toStroops(amount)) throw new Error("underfunded")
        w.move(from, to, toStroops(amount))
        const hash = w.hash()
        w.memos.set(`${from}|${memo}`, hash)
        w.memos.set(`${to}|${memo}`, hash)
        w.transfers.push({ from, to, amount, memo })
        return hash
      }),
    eventTxs: async (name, payment) => w.eventLog.filter((e) => e.name === name && e.payment === payment).map((e) => e.hash),
    findByMemo: async (a, memo) => w.memos.get(`${a}|${memo}`) ?? null,
    readReport: async (hash) => (w.eventLog.some((e) => e.hash === hash) ? { sender: "GRELAY", feePayer: "GRELAYFEE", code: sha(`code:${hash}`) } : null),
  }
}

export function fakeProofs(): ProofsLike {
  let n = 0
  return {
    newIdentity: () => ({ secret: `sim-secret-${++n}-${rand(4)}`, commitment: rand(31).padStart(64, "0") }),
    groupRoot: (c) => sha(c.join(",")),
    makeReport: async ({ secret, topic }) => ({ proof: { a: "0".repeat(128), b: "0".repeat(256), c: "0".repeat(128) }, code: sha(`${secret}|${topic}`) }),
    checkReport: async ({ report }) => !report.proof.a.startsWith("f"),
  }
}

let counter = 0
/** A database of its own, with the real migrations applied. Dropped by `drop`. */
export async function freshDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const base = new URL(process.env.DATABASE_URL ?? "postgres://levanta:levanta@localhost:5434/levanta")
  const admin = connect(Object.assign(new URL(base), { pathname: "/postgres" }).toString(), 1)
  const name = `levanta_test_${process.pid}_${Date.now()}_${counter++}`
  await admin.sql.unsafe(`create database ${name}`)
  const url = Object.assign(new URL(base), { pathname: `/${name}` }).toString()
  const setup = connect(url, 2)
  await migrateDatabase(setup)
  await setup.sql.end()
  return {
    url,
    drop: async () => {
      await admin.sql.unsafe(`drop database if exists ${name} with (force)`)
      await admin.sql.end()
    },
  }
}

/** One "process": its own connection pool and engine over the shared world and database. */
export function startProcess(world: World, url: string, over: Partial<Deps> = {}) {
  const database: Database = connect(url, 12)
  const engine = createEngine({
    database,
    cfg: testConfig,
    payments: fakePayments(world),
    classic: fakeClassic(world),
    proofs: fakeProofs(),
    now: () => world.clock,
    sleep: async (ms) => void (world.clock += ms),
    ...over,
  })
  return {
    engine,
    database,
    /** What a power cut does: connections drop, so the advisory locks go with them. Whatever was running is abandoned. */
    kill: () => database.sql.end({ timeout: 0 }),
    stop: () => database.sql.end({ timeout: 2 }),
  }
}
export type TestProcess = ReturnType<typeof startProcess>

export async function stepRow(p: TestProcess, paymentId: number, name: string) {
  return (await p.database.db.select().from(steps).where(eq(steps.paymentId, paymentId))).find((s) => s.name === name)
}
export async function paymentRow(p: TestProcess, id: number) {
  return (await p.database.db.select().from(paymentsTable).where(eq(paymentsTable.id, id)))[0]!
}
