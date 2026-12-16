import { describe, expect, it } from "vitest"
import { fromStroops, normalizeAmount, toStroops } from "../src/amounts.ts"

describe("amounts", () => {
  it("converts strings to stroops without floating point", () => {
    expect(toStroops("0")).toBe(0n)
    expect(toStroops("0.01")).toBe(100000n)
    expect(toStroops("12.5")).toBe(125000000n)
    expect(toStroops("0.0000001")).toBe(1n)
    expect(toStroops("922337203685.4775807")).toBe(9223372036854775807n)
    // would lose precision as a double
    expect(toStroops("90071992547.4099193")).toBe(900719925474099193n)
  })

  it("rejects what is not an amount", () => {
    for (const bad of ["", "-1", "1e3", "1.00000001", ".5", "5.", "1,5", " 1", "0x10", "NaN"]) {
      expect(() => toStroops(bad), bad).toThrow(RangeError)
    }
  })

  it("prints stroops without trailing zeros", () => {
    expect(fromStroops(0n)).toBe("0")
    expect(fromStroops(1n)).toBe("0.0000001")
    expect(fromStroops(100000n)).toBe("0.01")
    expect(fromStroops(1000000000n)).toBe("100")
    expect(fromStroops(900719925474099193n)).toBe("90071992547.4099193")
    expect(() => fromStroops(-1n)).toThrow(RangeError)
  })

  it("round-trips", () => {
    for (const s of ["1", "0.5", "123456.789", "0.0000001", "10000000000"]) expect(fromStroops(toStroops(s))).toBe(s)
  })

  it("normalizes padded decimals from other APIs", () => {
    expect(normalizeAmount("100.0000000")).toBe("100")
    expect(normalizeAmount("100.00000000")).toBe("100")
    expect(normalizeAmount("0.010")).toBe("0.01")
    expect(normalizeAmount("7")).toBe("7")
    expect(() => normalizeAmount("1.00000001")).toThrow(RangeError)
  })
})
