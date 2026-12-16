import { describe, expect, it } from "vitest"
import { CONTRACT_ERRORS, ContractError, parseContractError, scrub } from "../src/errors.ts"

describe("contract errors", () => {
  it("names every code of INTERFACES.md", () => {
    expect(Object.keys(CONTRACT_ERRORS)).toHaveLength(19)
    expect(CONTRACT_ERRORS[1]).toBe("NotFound")
    expect(CONTRACT_ERRORS[17]).toBe("InvalidProof")
    expect(CONTRACT_ERRORS[20]).toBe("NothingOwed")
  })

  it("reads the code out of a simulation error", () => {
    const e = parseContractError("HostError: Error(Contract, #11)\n\nEvent log (newest first):\n   0: ...", "release")
    expect(e).toBeInstanceOf(ContractError)
    expect(e?.code).toBe(11)
    expect(e?.codeName).toBe("BadStatus")
    expect(e?.fn).toBe("release")
    expect(e?.message).toContain("BadStatus")
  })

  it("keeps unknown codes and ignores other errors", () => {
    expect(parseContractError("Error(Contract, #99)", "x")?.codeName).toBe("Unknown")
    expect(parseContractError("Error(WasmVm, InvalidAction)", "x")).toBeUndefined()
    expect(parseContractError("", "x")).toBeUndefined()
  })

  it("scrubs long blobs and long text", () => {
    expect(scrub("bad " + "ab".repeat(100))).toBe("bad [blob]")
    expect(scrub("a b ".repeat(200))).toHaveLength(300)
  })
})
