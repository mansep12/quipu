import * as S from "@stellar/stellar-sdk"
import { PluginExecutionError } from "@openzeppelin/relayer-plugin-channels"
import type { Chain } from "./chain.ts"
import { fromStroops } from "./amounts.ts"
import { StellarError, UnknownOutcomeError, parseContractError } from "./errors.ts"
import { addr, decodeGroup, decodePayment, hexBytes, i128, proofScVal, u32, u64 } from "./encode.ts"
import type { GroupView, PaymentView, ReportInput, TxResult } from "./types.ts"

export interface ChannelsLike {
  submitSorobanTransaction(r: { func: string; auth: string[] }): Promise<{ hash: string | null; status: string | null }>
}

const LANDED_CHECKS = 5
const LANDED_EVERY_MS = 3000

interface AnyoneCall<T> {
  fn: string
  args: S.xdr.ScVal[]
  decode: (ret: S.xdr.ScVal | undefined) => T
  /** True when the effect of this call is already on the network, whoever sent it */
  landed: () => Promise<boolean>
  /** The value to return when the call landed but its own transaction could not be read */
  afterLanded: () => Promise<T>
}

export function createContract(chain: Chain, channels: ChannelsLike) {
  const id = chain.cfg.contractId
  const keypair = (secret: string) => S.Keypair.fromSecret(secret)
  const read = (fn: string, args: S.xdr.ScVal[]) => chain.read(id, fn, args)
  const noValue = () => undefined

  const getPayment = async (payment: number): Promise<PaymentView> => decodePayment(await read("get_payment", [u32(payment)]))
  const getGroup = async (group: number): Promise<GroupView> => decodeGroup(await read("get_group", [u32(group)]))

  /** Calls that need a specific key: `payer` (the funder unless given) pays, the given keys authorize. */
  async function signed<T>(fn: string, args: S.xdr.ScVal[], signers: S.Keypair[], decode: (r: S.xdr.ScVal | undefined) => T, payer?: S.Keypair): Promise<TxResult<T>> {
    const r = await chain.invoke(id, fn, args, { signers, source: payer })
    return { hash: r.hash, value: decode(r.value) }
  }

  const errorText = (e: unknown) => {
    const thrown = e as { message?: string; errorDetails?: unknown } | undefined
    return `${thrown?.message ?? ""} ${JSON.stringify(thrown?.errorDetails ?? "")}`
  }

  /**
   * Calls anyone may make. Channels first, the funder account if Channels fails.
   * After any doubt the contract state is checked before anything is sent again.
   */
  async function anyone<T>(c: AnyoneCall<T>): Promise<TxResult<T>> {
    // Fails with a typed error before any fee is spent. Nobody's signature can be added to a call anyone sends.
    const { auth } = await chain.dryRun(id, c.fn, c.args)
    if (auth.length) throw new StellarError(`${c.fn}: this call needs the signature of a party; use that party's key`)

    let rejected = false
    try {
      const nobody = new S.Account(S.Keypair.random().publicKey(), "0")
      const op = chain.buildTx(nobody, new S.Contract(id).call(c.fn, ...c.args)).operations[0]
      if (op?.type !== "invokeHostFunction") throw new StellarError(`${c.fn}: not a contract call`)
      const r = await channels.submitSorobanTransaction({ func: op.func.toXDR("base64"), auth: [] })
      if (r.hash) {
        const done = await chain.confirm(r.hash, c.fn)
        return { hash: r.hash, value: c.decode("returnValue" in done ? done.returnValue : undefined) }
      }
    } catch (e) {
      const typed = parseContractError(errorText(e), c.fn)
      if (typed) throw typed
      // A rejection or a failed transaction is final. Anything else may still land.
      rejected = e instanceof PluginExecutionError || (e instanceof StellarError && !(e instanceof UnknownOutcomeError))
    }

    for (let i = 0; ; i++) {
      if (await c.landed()) return { hash: null, value: await c.afterLanded() }
      if (rejected || i >= LANDED_CHECKS - 1) break
      await chain.sleep(LANDED_EVERY_MS)
    }

    try {
      const r = await chain.invoke(id, c.fn, c.args)
      return { hash: r.hash, value: c.decode(r.value) }
    } catch (e) {
      if (e instanceof UnknownOutcomeError) throw e
      if (await c.landed()) return { hash: null, value: await c.afterLanded() }
      throw e
    }
  }

  /** What an ended payment could not send yet, in stroops */
  const owedStroops = async (payment: number) => S.scValToNative(await read("owed", [u32(payment)])) as [bigint, bigint]
  const owedTotal = async (payment: number) => (await owedStroops(payment)).reduce((a, b) => a + b, 0n)

  const statusIs = (payment: number, ...names: PaymentView["status"][]) => async () => names.includes((await getPayment(payment)).status)

  return {
    getGroup,
    getPayment,
    async topic(payment: number): Promise<string> {
      return Buffer.from(S.scValToNative(await read("topic", [u32(payment)])) as Uint8Array).toString("hex")
    },

    async createGroup(p: {
      companySecret: string
      contractor: string
      token?: string
      companyPayout: string
      contractorPayout: string
      root: string
      members: number
      threshold: number
      /** Pays the fee instead of the funder. The mailbox can, so payments do not queue for one account. */
      payerSecret?: string
    }) {
      const company = keypair(p.companySecret)
      return signed(
        "create_group",
        [addr(company.publicKey()), addr(p.contractor), addr(p.token ?? chain.sac), addr(p.companyPayout), addr(p.contractorPayout), hexBytes(p.root, 32, "root"), u32(p.members), u32(p.threshold)],
        [company],
        (r) => Number(S.scValToNative(r!)),
        p.payerSecret ? keypair(p.payerSecret) : undefined,
      )
    },

    async approveGroup(p: { contractorSecret: string; group: number; root: string; threshold: number; token?: string; contractorPayout: string; payerSecret?: string }) {
      return signed(
        "approve_group",
        [u32(p.group), hexBytes(p.root, 32, "root"), u32(p.threshold), addr(p.token ?? chain.sac), addr(p.contractorPayout)],
        [keypair(p.contractorSecret)],
        noValue,
        p.payerSecret ? keypair(p.payerSecret) : undefined,
      )
    },

    /** Signed by the company and by the mailbox, as the contract requires. The mailbox also pays. */
    async createPayment(p: { companySecret: string; mailboxSecret: string; group: number; total: string; wages: string; wait: number; deadline: number }) {
      const mailbox = keypair(p.mailboxSecret)
      return signed(
        "create_payment",
        [u32(p.group), i128(p.total), i128(p.wages), addr(mailbox.publicKey()), u64(p.wait), u64(p.deadline)],
        [keypair(p.companySecret), mailbox],
        (r) => Number(S.scValToNative(r!)),
        mailbox,
      )
    },

    async declare(p: { contractorSecret: string; payment: number }) {
      return signed("declare", [u32(p.payment)], [keypair(p.contractorSecret)], noValue)
    },

    async collect(payment: number) {
      return anyone({ fn: "collect", args: [u32(payment)], decode: noValue, landed: async () => (await getPayment(payment)).status !== "Created", afterLanded: async () => undefined })
    },

    async sweep(payment: number) {
      const { mailbox } = await getPayment(payment)
      const balance = async () => BigInt(S.scValToNative(await chain.read(chain.sac, "balance", [addr(mailbox)])) as bigint)
      const before = await balance()
      return anyone({
        fn: "sweep",
        args: [u32(payment)],
        decode: (r) => fromStroops(S.scValToNative(r!) as bigint),
        landed: async () => (await balance()) === 0n,
        afterLanded: async () => fromStroops(before),
      })
    },

    /** The report is never logged and never part of an error message. */
    async raiseHand(p: { payment: number; report: ReportInput }) {
      const before = (await getPayment(p.payment)).reports
      return anyone({
        fn: "raise_hand",
        args: [u32(p.payment), proofScVal(p.report.proof), hexBytes(p.report.code, 32, "code")],
        decode: (r) => Number(S.scValToNative(r!)),
        landed: async () => {
          // Re-simulating tells whether this very code was already counted.
          try {
            await chain.read(id, "raise_hand", [u32(p.payment), proofScVal(p.report.proof), hexBytes(p.report.code, 32, "code")])
            return false
          } catch (e) {
            return (e as { codeName?: string }).codeName === "AlreadyReported"
          }
        },
        afterLanded: async () => Math.max((await getPayment(p.payment)).reports, before),
      })
    },

    async release(payment: number) {
      return anyone({ fn: "release", args: [u32(payment)], decode: noValue, landed: statusIs(payment, "Paid"), afterLanded: async () => undefined })
    },

    /** With the contractor's key at any time; without it, only once the deadline has passed. */
    async settle(p: { payment: number; contractorSecret?: string }) {
      if (p.contractorSecret) return signed("settle", [u32(p.payment)], [keypair(p.contractorSecret)], noValue)
      return anyone({ fn: "settle", args: [u32(p.payment)], decode: noValue, landed: statusIs(p.payment, "Settled"), afterLanded: async () => undefined })
    },

    async refund(payment: number) {
      return anyone({ fn: "refund", args: [u32(payment)], decode: noValue, landed: statusIs(payment, "Refunded"), afterLanded: async () => undefined })
    },

    async owed(payment: number) {
      const [company, contractor] = await owedStroops(payment)
      return { company: fromStroops(company), contractor: fromStroops(contractor) }
    },

    /** Sends again what a payout account could not receive. Returns the amount sent. */
    async claim(payment: number) {
      const before = await owedTotal(payment)
      return anyone({
        fn: "claim",
        args: [u32(payment)],
        decode: (r) => fromStroops(S.scValToNative(r!) as bigint),
        landed: async () => (await owedTotal(payment)) < before,
        afterLanded: async () => fromStroops(before - (await owedTotal(payment))),
      })
    },
  }
}
