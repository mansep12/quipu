import * as S from "@stellar/stellar-sdk"
import { describe, expect, it } from "vitest"
import { createChain, type Rpc } from "../src/chain.ts"
import { ContractError, StellarError, UnknownOutcomeError } from "../src/errors.ts"
import { CONTRACT, fakeRpc, noSleep, successSim, testConfig } from "./helpers.ts"

const chainWith = (rpc: ReturnType<typeof fakeRpc>) => createChain(testConfig(), { rpc: rpc as unknown as Rpc, sleep: noSleep })

function unsignedEntry(signer: S.Keypair) {
  const invocation = new S.xdr.SorobanAuthorizedInvocation({
    function: S.xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new S.xdr.InvokeContractArgs({ contractAddress: new S.Address(CONTRACT).toScAddress(), functionName: "f", args: [] }),
    ),
    subInvocations: [],
  })
  return S.authorizeInvocation({ signer, validUntilLedgerSeq: 1, invocation, networkPassphrase: S.Networks.TESTNET, publicKey: signer.publicKey() })
}

describe("simulation errors", () => {
  it("become a typed contract error that never repeats the arguments", async () => {
    const proofHex = "ab".repeat(128)
    const rpc = fakeRpc({
      simulateTransaction: async () => ({ latestLedger: 1, error: `HostError: Error(Contract, #17)\n\nEvent log:\n fn_call raise_hand ${proofHex}`, events: [] }),
    })
    const err = await chainWith(rpc).read(CONTRACT, "raise_hand").catch((e) => e)
    expect(err).toBeInstanceOf(ContractError)
    expect(err.codeName).toBe("InvalidProof")
    expect(err.message).not.toContain("abab")
  })

  it("other failures keep only the first line, without blobs", async () => {
    const rpc = fakeRpc({
      simulateTransaction: async () => ({ latestLedger: 1, error: `HostError: Error(WasmVm, InvalidAction)\n data: ${"cd".repeat(100)}`, events: [] }),
    })
    const err = await chainWith(rpc).read(CONTRACT, "f").catch((e) => e)
    expect(err).toBeInstanceOf(StellarError)
    expect(err.message).toContain("WasmVm")
    expect(err.message).not.toContain("cdcd")
  })
})

describe("an RPC server that cannot be reached", () => {
  const down = (status?: number) => Object.assign(new Error("down"), { name: "AxiosError", response: status ? { status } : undefined })

  it("is asked again, and the call succeeds once it answers", async () => {
    const failures = [down(), down(503)]
    const rpc = fakeRpc({
      simulateTransaction: async () => {
        const e = failures.shift()
        if (e) throw e
        return successSim(S.nativeToScVal(7, { type: "u32" }))
      },
    })
    expect(S.scValToNative(await chainWith(rpc).read(CONTRACT, "f"))).toBe(7)
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(3)
  })

  it("is given up on after three tries", async () => {
    const rpc = fakeRpc({ simulateTransaction: async () => Promise.reject(down(429)) })
    await expect(chainWith(rpc).read(CONTRACT, "f")).rejects.toThrow("down")
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(3)
  })

  it("is not asked again when it refuses the request itself", async () => {
    const rpc = fakeRpc({ simulateTransaction: async () => Promise.reject(down(400)) })
    await expect(chainWith(rpc).read(CONTRACT, "f")).rejects.toThrow("down")
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1)
  })

  it("is offered the same signed transaction again, never a new one", async () => {
    const failures = [down()]
    const rpc = fakeRpc({
      sendTransaction: async () => {
        const e = failures.shift()
        if (e) throw e
        return { status: "DUPLICATE" }
      },
    })
    const r = await chainWith(rpc).invoke(CONTRACT, "f", [])
    const sent = (rpc.sendTransaction.mock.calls as unknown[][]).map((c) => Buffer.from((c[0] as S.Transaction).hash()).toString("hex"))
    expect(sent).toEqual([r.hash, r.hash])
  })
})

describe("invoke", () => {
  it("sends one transaction signed by the source and returns its hash and value", async () => {
    const rpc = fakeRpc({ getTransaction: async () => ({ status: "SUCCESS", returnValue: S.nativeToScVal(7, { type: "u32" }) }) })
    const chain = chainWith(rpc)
    const r = await chain.invoke(CONTRACT, "create_group", [])
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(1)
    const sent = (rpc.sendTransaction.mock.calls as unknown[][])[0]![0] as S.Transaction
    expect(r.hash).toBe(Buffer.from(sent.hash()).toString("hex"))
    expect(sent.signatures).toHaveLength(1)
    expect(S.scValToNative(r.value!)).toBe(7)
  })

  it("signs the authorization entries of the given keys, and simulates again with them", async () => {
    const company = S.Keypair.random()
    const mailbox = S.Keypair.random()
    const entries = [await unsignedEntry(company), await unsignedEntry(mailbox)]
    const rpc = fakeRpc({ simulateTransaction: async () => successSim(S.xdr.ScVal.scvVoid(), entries) })
    const chain = chainWith(rpc)
    await chain.invoke(CONTRACT, "create_payment", [], { signers: [company, mailbox] })

    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(2)
    const sent = (rpc.sendTransaction.mock.calls as unknown[][])[0]![0] as S.Transaction
    const op = sent.operations[0] as S.Operation.InvokeHostFunction
    expect(op.auth).toHaveLength(2)
    // each entry now expires at the ledger we chose (1000 + 200), which only a signing call sets
    for (const e of op.auth!) expect(JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toContain("1200")
  })

  it("fails before sending when a signer is wrong for every entry", async () => {
    const entries = [await unsignedEntry(S.Keypair.random())]
    const rpc = fakeRpc({
      simulateTransaction: async (tx: S.Transaction) => {
        const op = tx.operations[0] as S.Operation.InvokeHostFunction
        return op.auth?.length ? { latestLedger: 1, error: "HostError: auth failed", events: [] } : successSim(S.xdr.ScVal.scvVoid(), entries)
      },
    })
    await expect(chainWith(rpc).invoke(CONTRACT, "f", [], { signers: [S.Keypair.random()] })).rejects.toThrow(StellarError)
    expect(rpc.sendTransaction).not.toHaveBeenCalled()
  })
})

describe("submitting", () => {
  it("offers the same signed transaction again when the network says try again", async () => {
    const answers = ["TRY_AGAIN_LATER", "TRY_AGAIN_LATER", "PENDING"]
    const rpc = fakeRpc({ sendTransaction: async () => ({ status: answers.shift() }) })
    await chainWith(rpc).invoke(CONTRACT, "f", [])
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(3)
    const [a, b] = [0, 2].map((i) => Buffer.from(((rpc.sendTransaction.mock.calls as unknown[][])[i]![0] as unknown as S.Transaction).hash()).toString("hex"))
    expect(a).toBe(b)
  })

  it("throws when the network rejects the transaction", async () => {
    const rpc = fakeRpc({ sendTransaction: async () => ({ status: "ERROR" }) })
    await expect(chainWith(rpc).invoke(CONTRACT, "f", [])).rejects.toThrow(/rejected/)
  })

  it("throws when the transaction fails on the network", async () => {
    const rpc = fakeRpc({ getTransaction: async () => ({ status: "FAILED" }) })
    await expect(chainWith(rpc).invoke(CONTRACT, "f", [])).rejects.toThrow(/failed/)
  })

  it("reports an unknown outcome with the hash and does not send twice", async () => {
    const rpc = fakeRpc({ getTransaction: async () => ({ status: "NOT_FOUND" }) })
    const err = await chainWith(rpc).invoke(CONTRACT, "f", []).catch((e) => e)
    expect(err).toBeInstanceOf(UnknownOutcomeError)
    expect(err.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(1)
  })

  it("never runs two funder transactions at once", async () => {
    let open = 0
    let overlap = false
    const rpc = fakeRpc({
      sendTransaction: async () => {
        if (++open > 1) overlap = true
        await new Promise((r) => setTimeout(r, 5))
        return { status: "PENDING" }
      },
      getTransaction: async () => {
        open--
        return { status: "SUCCESS", returnValue: S.xdr.ScVal.scvVoid() }
      },
    })
    const chain = chainWith(rpc)
    await Promise.all([chain.invoke(CONTRACT, "a", []), chain.invoke(CONTRACT, "b", []), chain.invoke(CONTRACT, "c", [])])
    expect(overlap).toBe(false)
  })
})
