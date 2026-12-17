import { useOneThread as proveOnOneThread } from "@levanta/alarm/server"
import { configFromEnv as paymentsConfig, createPayments } from "@levanta/payments"
import { connect, migrateDatabase } from "../db/client"
import { createClassic } from "./classic"
import { configFromEnv } from "./config"
import { createEngine, type Engine } from "./engine"
import "./env"
import { createProofs } from "./proofs"

const store = globalThis as { __levanta?: Promise<Engine> }

async function boot(): Promise<Engine> {
  const cfg = configFromEnv()
  const database = connect(cfg.databaseUrl)
  await migrateDatabase(database)
  await proveOnOneThread()
  return createEngine({
    database,
    cfg,
    payments: createPayments(paymentsConfig()),
    classic: createClassic(cfg),
    proofs: createProofs(cfg),
    now: Date.now,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  })
}

/** One engine per process (kept across hot reloads). A failed start is tried again on the next request. */
export function getEngine(): Promise<Engine> {
  store.__levanta ??= boot().catch((e) => {
    store.__levanta = undefined
    throw e
  })
  return store.__levanta
}
