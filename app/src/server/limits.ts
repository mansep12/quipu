import { lt, sql } from "drizzle-orm"
import { limits } from "../db/schema"
import type { Deps } from "./types"

/** Global per-minute counters. They count requests, never who made them. */
export function createLimits({ database: { db }, now }: Pick<Deps, "database" | "now">) {
  return {
    /** Counts one use of `bucket` and says whether it is still within `perMinute`. */
    async allow(bucket: string, perMinute: number): Promise<boolean> {
      const window = Math.floor(now() / 60_000)
      const [row] = await db
        .insert(limits)
        .values({ bucket, window, count: 1 })
        .onConflictDoUpdate({ target: [limits.bucket, limits.window], set: { count: sql`${limits.count} + 1` } })
        .returning({ count: limits.count })
      if ((row?.count ?? 0) === 1) await db.delete(limits).where(lt(limits.window, window - 10))
      return (row?.count ?? 0) <= perMinute
    },
  }
}
export type Limits = ReturnType<typeof createLimits>
