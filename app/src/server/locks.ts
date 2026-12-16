import type { Sql } from "../db/client"

/** Advisory lock namespaces (first key of pg_advisory_lock(int, int)). */
const NS = { migrate: 1, payment: 2, funder: 3, account: 4, global: 5, create: 6 } as const

async function held<T>(sql: Sql, ns: number, key: number, mode: "try" | "wait", fn: () => Promise<T>): Promise<{ locked: true; value: T } | { locked: false }> {
  // A reserved connection owns the session lock; if the process dies the lock dies with it.
  const conn = await sql.reserve()
  try {
    if (mode === "try") {
      const [row] = await conn`select pg_try_advisory_lock(${ns}, ${key}) as ok`
      if (!row?.ok) return { locked: false }
    } else {
      await conn`select pg_advisory_lock(${ns}, ${key})`
    }
    return { locked: true, value: await fn() }
  } finally {
    await conn`select pg_advisory_unlock_all()`.catch(() => undefined)
    conn.release()
  }
}

/** Runs `fn` if no other process is working on this payment. */
export const withPaymentLock = <T>(sql: Sql, paymentId: number, fn: () => Promise<T>) => held(sql, NS.payment, paymentId, "try", fn)

/** Waits up to `maxMs` for the payment lock. */
export async function withPaymentLockWait<T>(sql: Sql, paymentId: number, maxMs: number, sleep: (ms: number) => Promise<void>, now: () => number, fn: () => Promise<T>) {
  const until = now() + maxMs
  for (;;) {
    const r = await withPaymentLock(sql, paymentId, fn)
    if (r.locked || now() >= until) return r
    await sleep(400)
  }
}

/** Every transaction signed by the funder account takes this lock first: one sequence number, many processes. Order of locks: payment, then funder. */
export const withFunderLock = async <T>(sql: Sql, fn: () => Promise<T>): Promise<T> => {
  const r = await held(sql, NS.funder, 1, "wait", fn)
  return (r as { value: T }).value
}

/**
 * The contract numbers groups and payments one by one. Two creations simulated at the same moment expect the same
 * number, and the second one fails on the network. So each kind is created one at a time.
 */
export const withCreateLock = async <T>(sql: Sql, kind: "group" | "payment", fn: () => Promise<T>): Promise<T> => {
  const r = await held(sql, NS.create, kind === "group" ? 1 : 2, "wait", fn)
  return (r as { value: T }).value
}

/** Same idea for the demo payout accounts, which send their USDC back to the funder. */
export async function withAccountLock<T>(sql: Sql, address: string, fn: () => Promise<T>): Promise<T> {
  const [row] = await sql`select hashtext(${address}) as k`
  const r = await held(sql, NS.account, Number(row?.k ?? 0), "wait", fn)
  return (r as { value: T }).value
}

