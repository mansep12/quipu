import { describe, expect, it } from "vitest"
import { createGate } from "../src/gate.ts"

function clock() {
  let t = 10_000
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) }
}

describe("gate", () => {
  it("spaces calls with the same key by more than a second, and never overlaps them", async () => {
    const c = clock()
    const run = createGate(c)
    const starts: number[] = []
    let active = 0
    const job = async () => {
      expect(++active).toBe(1)
      starts.push(c.now())
      await Promise.resolve()
      active--
    }
    await Promise.all([run("GET /a", job), run("GET /a", job), run("GET /a", job)])
    expect(starts[1]! - starts[0]!).toBeGreaterThanOrEqual(1100)
    expect(starts[2]! - starts[1]!).toBeGreaterThanOrEqual(1100)
  })

  it("does not delay other keys", async () => {
    const c = clock()
    const run = createGate(c)
    const starts: Record<string, number> = {}
    await Promise.all([run("GET /a", async () => void (starts.a = c.now())), run("GET /b", async () => void (starts.b = c.now()))])
    expect(starts.a).toBe(starts.b)
  })

  it("does not wait when enough time has passed", async () => {
    const c = clock()
    const run = createGate(c)
    await run("k", async () => {})
    c.advance(5000)
    const before = c.now()
    await run("k", async () => {})
    expect(c.now()).toBe(before)
  })

  it("keeps going after a failure", async () => {
    const c = clock()
    const run = createGate(c)
    await expect(run("k", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
    await expect(run("k", async () => 42)).resolves.toBe(42)
  })
})
