import { resolve } from "node:path"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"
import * as schema from "./schema"

export type Sql = ReturnType<typeof postgres>
export type Db = ReturnType<typeof drizzle<typeof schema>>
export interface Database {
  sql: Sql
  db: Db
}

/** Pool and Drizzle on top of it. Migrations are applied by `migrateDatabase`. */
export function connect(url: string, max = 20): Database {
  const sql = postgres(url, { max, onnotice: () => undefined })
  return { sql, db: drizzle(sql, { schema }) }
}

/** Applies the migrations in app/drizzle. Safe to run from several processes at once. */
export async function migrateDatabase({ sql, db }: Database): Promise<void> {
  const conn = await sql.reserve()
  try {
    await conn`select pg_advisory_lock(1, 0)`
    await migrate(db, { migrationsFolder: resolve(process.cwd(), "drizzle") })
  } finally {
    await conn`select pg_advisory_unlock_all()`.catch(() => undefined)
    conn.release()
  }
}

export { schema }
