import { and, eq, gt, inArray } from "drizzle-orm"
import { payments as paymentsTable } from "../db/schema"
import type { CreateDemoInput, DemoCreated, PaymentCreated, CreatePaymentInput } from "../lib/types"
import { createActions } from "./actions"
import { createAdvance } from "./advance"
import { createChainReader } from "./chain-reader"
import { DEMO, INVITATIONS_PER_MINUTE, OPERATOR_LOGINS_PER_MINUTE } from "./constants"
import { ApiError, logText } from "./errors"
import { createLimits } from "./limits"
import { createSignup } from "./signup"
import { createStepRunner } from "./steps"
import type { Deps } from "./types"
import { createView } from "./view"

/** Passes that run at once in this process: each holds a database connection for its lock. */
const MAX_PASSES = 5
/** A drive loop sleeps through waits shorter than this; longer ones are left to reads and the job route. */
const MAX_SLEEP_MS = 150_000
const MAX_DRIVE_MS = 8 * 60_000
/** Longer than any payment can last: 7 days to deposit, plus a wait of up to 30. */
const OPEN_WINDOW_MS = 45 * 24 * 3600_000

export function createEngine(deps: Deps) {
  const chain = createChainReader(deps)
  const runner = createStepRunner(deps)
  const limits = createLimits(deps)
  const signup = createSignup(deps)
  const view = createView(deps, chain)
  const actions = createActions(deps, chain, runner, limits, view.contractUrl)
  const { advance: advanceOnce } = createAdvance({ ...deps, chain, runner })
  const { db } = deps.database

  let passes = 0
  /** advance(paymentId): everything that can run now, under the payment's advisory lock. */
  async function advance(paymentId: number) {
    while (passes >= MAX_PASSES) await deps.sleep(200)
    passes++
    try {
      return await advanceOnce(paymentId)
    } finally {
      passes--
    }
  }

  const driving = new Set<number>()
  /** Keeps advancing a payment through short waits (a 7 second hand, a 2 minute wait). One loop per payment per process. */
  async function drive(paymentId: number): Promise<void> {
    if (driving.has(paymentId)) return
    driving.add(paymentId)
    try {
      const until = deps.now() + MAX_DRIVE_MS
      while (deps.now() < until) {
        const r = await advance(paymentId)
        if (r.busy || r.wakeAt === null) return
        const pause = r.wakeAt - deps.now()
        if (pause > MAX_SLEEP_MS) return
        await deps.sleep(Math.max(500, pause))
      }
    } catch (e) {
      console.error(`[levanta] payment ${paymentId}: ${logText(e)}`)
    } finally {
      driving.delete(paymentId)
    }
  }

  async function openPayments(): Promise<number[]> {
    const rows = await db
      .select({ id: paymentsTable.id })
      .from(paymentsTable)
      .where(and(inArray(paymentsTable.stage, ["preparing", "created", "live"]), gt(paymentsTable.createdAt, new Date(deps.now() - OPEN_WINDOW_MS))))
    return rows.map((r) => r.id)
  }

  /** True when a read of this payment should also push it forward. */
  async function needsWork(paymentId: number): Promise<boolean> {
    const [p] = await db.select().from(paymentsTable).where(eq(paymentsTable.id, paymentId))
    if (!p || p.stage === "done") return false
    if (p.stage === "enrolling") return !p.mailboxAddress
    return true
  }

  return {
    cfg: deps.cfg,
    advance,
    drive,
    needsWork,
    openPayments,
    view: view.get,
    hands: view.hands,
    members: signup.members,
    previewInvitation: signup.preview,

    createDemo({ people }: CreateDemoInput): Promise<DemoCreated> {
      return signup.create({ kind: "demo", total: DEMO.total, wages: DEMO.wages, waitSeconds: DEMO.waitSeconds, realPeople: people })
    },

    createPayment(input: CreatePaymentInput): Promise<PaymentCreated> {
      return signup.create({ kind: "real", ...input })
    },

    async useInvitation(code: string, commitment: string) {
      if (!(await limits.allow("invitations", INVITATIONS_PER_MINUTE))) throw new ApiError("busy")
      return signup.use(code, commitment)
    },

    async kindOf(paymentId: number): Promise<"demo" | "real"> {
      const [p] = await db.select({ kind: paymentsTable.kind }).from(paymentsTable).where(eq(paymentsTable.id, paymentId))
      if (!p) throw new ApiError("not_found")
      return p.kind
    },

    /** Global counter for the operator login. */
    allowOperatorAttempt: () => limits.allow("operator", OPERATOR_LOGINS_PER_MINUTE),

    ...actions,
  }
}
export type Engine = ReturnType<typeof createEngine>
