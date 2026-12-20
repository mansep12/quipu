import * as S from "@stellar/stellar-sdk"
import { StellarError, UnknownOutcomeError, parseContractError, scrub } from "./errors.ts"
import type { PaymentsConfig } from "./types.ts"

const RPC_CALLS = ["getAccount", "simulateTransaction", "sendTransaction", "getTransaction", "getLatestLedger", "getLedgerEntries"] as const
export type Rpc = Pick<S.rpc.Server, (typeof RPC_CALLS)[number]>

export interface ChainDeps {
  rpc: Rpc
  sleep: (ms: number) => Promise<void>
  fetch: typeof fetch
}

const BASE_FEE = "100000"
const POLL_EVERY_MS = 2000
const POLL_ATTEMPTS = 25
const AUTH_LEDGERS = 200
/** Pauses before asking the RPC server again when it could not be reached */
const RPC_RETRY_MS = [500, 1500]

/** The server did not answer, or answered that it is busy or broken. A refusal of the request itself is not this. */
function unreachable(e: unknown): boolean {
  const err = e as { name?: string; response?: { status?: number } } | null
  if (err?.name !== "AxiosError") return false
  const status = err.response?.status
  return status === undefined || status === 429 || status >= 500
}

export type Chain = ReturnType<typeof createChain>

/** Keys, network access and the primitives every Stellar step uses. */
export function createChain(cfg: PaymentsConfig, deps: Partial<ChainDeps> = {}) {
  const server: Rpc = deps.rpc ?? new S.rpc.Server(cfg.rpcUrl)
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  // Every one of these requests can be made again: reads change nothing, and the network counts
  // a signed transaction once however many times it is offered.
  const rpc = Object.fromEntries(
    RPC_CALLS.map((name) => [
      name,
      async (...args: unknown[]) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await (server[name] as (...a: unknown[]) => Promise<unknown>).apply(server, args)
          } catch (e) {
            const pause = RPC_RETRY_MS[attempt]
            if (pause === undefined || !unreachable(e)) throw e
            await sleep(pause)
          }
        }
      },
    ]),
  ) as unknown as Rpc
  const fetchFn = deps.fetch ?? fetch
  const funder = S.Keypair.fromSecret(cfg.funderSecret)
  const usdc = new S.Asset("USDC", cfg.usdcIssuer)
  const sac = usdc.contractId(cfg.networkPassphrase)

  // The funder account signs many transactions: one at a time, so sequence numbers never collide.
  let tail: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn)
    tail = run.catch(() => undefined)
    return run
  }
  const locked = <T>(source: S.Keypair, fn: () => Promise<T>) => (source.publicKey() === funder.publicKey() ? serial(fn) : fn())

  const buildTx = (acct: S.Account, op: S.xdr.Operation[] | S.xdr.Operation) =>
    [op].flat().reduce(
      (b, o) => b.addOperation(o),
      new S.TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: cfg.networkPassphrase }),
    ).setTimeout(60).build()
  const freshAccount = async (source: S.Keypair) => {
    const a = await rpc.getAccount(source.publicKey())
    return new S.Account(a.accountId(), a.sequenceNumber())
  }

  async function simulate(tx: S.Transaction, fn: string) {
    const sim = await rpc.simulateTransaction(tx)
    if (S.rpc.Api.isSimulationError(sim)) throw parseContractError(sim.error, fn) ?? new StellarError(`${fn}: ${scrub(sim.error.split("\n")[0] ?? "")}`)
    if (S.rpc.Api.isSimulationRestore(sim)) throw new StellarError(`${fn}: contract state is archived and must be restored`)
    return sim
  }

  /** Simulates a call as nobody: what it would return and which authorizations it asks for. */
  async function dryRun(contractId: string, fn: string, args: S.xdr.ScVal[] = []) {
    const nobody = new S.Account(S.Keypair.random().publicKey(), "0")
    const sim = await simulate(buildTx(nobody, new S.Contract(contractId).call(fn, ...args)), fn)
    if (!sim.result) throw new StellarError(`${fn}: simulation returned no value`)
    return { retval: sim.result.retval, auth: sim.result.auth }
  }

  const read = async (contractId: string, fn: string, args: S.xdr.ScVal[] = []): Promise<S.xdr.ScVal> => (await dryRun(contractId, fn, args)).retval

  /** The transaction landed, or an error says why not. Never resends. */
  async function confirm(hash: string, fn: string) {
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      const r = await rpc.getTransaction(hash)
      if (r.status === "SUCCESS") return r
      if (r.status === "FAILED") throw new StellarError(`${fn}: transaction failed (${hash})`)
      await sleep(POLL_EVERY_MS)
    }
    throw new UnknownOutcomeError(fn, hash)
  }

  async function submit(tx: S.Transaction, fn: string) {
    const hash = Buffer.from(tx.hash()).toString("hex")
    for (let attempt = 0; ; attempt++) {
      const r = await rpc.sendTransaction(tx)
      if (r.status === "ERROR") throw new StellarError(`${fn}: rejected by the network, ${r.errorResult?.result.type ?? "no reason given"} (${hash})`)
      if (r.status !== "TRY_AGAIN_LATER") break
      // Not accepted yet, so the same signed envelope can be offered again.
      if (attempt >= 3) throw new StellarError(`${fn}: network busy, transaction not submitted`)
      await sleep(3000)
    }
    return confirm(hash, fn).then((r) => ({ hash, response: r }))
  }

  /** Classic operations in one transaction. `source` signs with `extra`. */
  function sendClassic(fn: string, source: S.Keypair, ops: S.xdr.Operation[], extra: S.Keypair[] = []) {
    return locked(source, async () => {
      const tx = buildTx(await freshAccount(source), ops)
      tx.sign(source, ...extra)
      return (await submit(tx, fn)).hash
    })
  }

  /**
   * Contract call with `source` paying and `signers` authorizing. Simulates, signs the
   * authorization entries, simulates again with them, then sends once.
   */
  function invoke(
    contractId: string,
    fn: string,
    args: S.xdr.ScVal[],
    o: { source?: S.Keypair; signers?: S.Keypair[] } = {},
  ) {
    const source = o.source ?? funder
    return locked(source, async () => {
      const first = buildTx(await freshAccount(source), new S.Contract(contractId).call(fn, ...args))
      const sim = await simulate(first, fn)
      const invokeOp = first.operations[0]
      if (invokeOp?.type !== "invokeHostFunction") throw new StellarError(`${fn}: not a contract call`)

      let prepared: S.Transaction
      const entries = sim.result?.auth ?? []
      if (entries.length === 0 || !o.signers?.length) {
        prepared = S.rpc.assembleTransaction(first, sim).build()
      } else {
        const until = (await rpc.getLatestLedger()).sequence + AUTH_LEDGERS
        const signed = await Promise.all(entries.map((e) => signEntry(e, o.signers!, until)))
        const second = buildTx(
          await freshAccount(source),
          S.Operation.invokeHostFunction({ func: invokeOp.func, auth: signed }),
        )
        prepared = S.rpc.assembleTransaction(second, await simulate(second, fn)).build()
      }
      prepared.sign(source)
      const { hash, response } = await submit(prepared, fn)
      return { hash, value: "returnValue" in response ? response.returnValue : undefined }
    })
  }

  async function signEntry(entry: S.xdr.SorobanAuthorizationEntry, signers: S.Keypair[], until: number) {
    let out = entry
    for (const k of signers) {
      try {
        out = await S.authorizeEntry(out, k, until, cfg.networkPassphrase, k.publicKey())
      } catch (e) {
        // This entry is for another address; the second simulation catches any entry left unsigned.
        if (!/no credential node/.test(String((e as Error).message))) throw e
      }
    }
    return out
  }

  async function horizonAccount(address: string) {
    const r = await fetchFn(`${cfg.horizonUrl}/accounts/${address}`)
    if (!r.ok) throw new StellarError(`account ${address} not found on the network (${r.status})`)
    return (await r.json()) as HorizonAccount
  }

  return { cfg, rpc, sleep, fetch: fetchFn, funder, usdc, sac, simulate, dryRun, read, invoke, sendClassic, confirm, horizonAccount, buildTx }
}

interface HorizonAccount {
  signers: { key: string; weight: number }[]
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number }
  balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string; is_authorized?: boolean; limit?: string }[]
}
