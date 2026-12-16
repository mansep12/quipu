import { describe, expect, it } from "vitest"
import { decryptSecret, encryptSecret, checkSession, safeEqual, signSession } from "../../src/server/crypto"
import { HTTP_STATUS, toApiError } from "../../src/server/errors"
import { ContractError, FystackError, WebhookError } from "@levanta/payments"
import { guard, isOperator, operatorCookie, paymentId, readJson, requireCron, sameOrigin } from "../../src/server/http"
import { reportSchema, useInvitationSchema } from "../../src/server/schemas"
import { testConfig } from "./fakes"

const req = (headers: Record<string, string>, body?: string) => new Request("http://localhost:3200/api/x", { method: "POST", headers, body })

describe("cross-site protection", () => {
  it("accepts same-origin browsers and tools without browser headers", () => {
    expect(() => sameOrigin(req({ host: "localhost:3200", origin: "http://localhost:3200", "sec-fetch-site": "same-origin" }))).not.toThrow()
    expect(() => sameOrigin(req({}))).not.toThrow()
  })
  it("refuses another site, however it says so", () => {
    expect(() => sameOrigin(req({ "sec-fetch-site": "cross-site" }))).toThrow()
    expect(() => sameOrigin(req({ "sec-fetch-site": "same-site" }))).toThrow()
    expect(() => sameOrigin(req({ host: "localhost:3200", origin: "https://evil.example" }))).toThrow()
    expect(() => sameOrigin(req({ host: "localhost:3200", origin: "null" }))).toThrow()
  })
})

describe("secrets", () => {
  it("compares in constant time and rejects any difference", () => {
    expect(safeEqual("abc", "abc")).toBe(true)
    expect(safeEqual("abc", "abd")).toBe(false)
    expect(safeEqual("abc", "abcd")).toBe(false)
    expect(safeEqual("", "x")).toBe(false)
  })
  it("the cron route wants the exact bearer token", () => {
    expect(() => requireCron(req({ authorization: `Bearer ${testConfig.cronSecret}` }), testConfig)).not.toThrow()
    for (const h of [{} as Record<string, string>, { authorization: "Bearer nope" }, { authorization: testConfig.cronSecret }, { authorization: "Bearer " }]) expect(() => requireCron(req(h), testConfig)).toThrow()
  })
  it("the operator cookie works for its token only and expires", () => {
    const cookie = operatorCookie(testConfig, 1000).split(";")[0]!
    expect(operatorCookie(testConfig, 1000)).toContain("HttpOnly")
    expect(isOperator(req({ cookie }), testConfig, 2000)).toBe(true)
    expect(isOperator(req({ cookie }), testConfig, 1000 + 13 * 3600_000)).toBe(false)
    expect(isOperator(req({ cookie }), { ...testConfig, operatorToken: "other" }, 2000)).toBe(false)
    expect(isOperator(req({}), testConfig, 2000)).toBe(false)
    expect(checkSession("t", signSession("t", 5000).replace(/.$/, "x"), 1)).toBe(false)
  })
  it("encrypts with AES-256-GCM and binds the secret to its payment", () => {
    const stored = encryptSecret("key", 7, "SSECRET")
    expect(stored).not.toContain("SSECRET")
    expect(decryptSecret("key", 7, stored)).toBe("SSECRET")
    expect(() => decryptSecret("key", 8, stored)).toThrow()
    expect(() => decryptSecret("other", 7, stored)).toThrow()
    expect(() => decryptSecret("key", 7, stored.slice(0, -2) + "AA")).toThrow()
  })
})

describe("inputs and errors", () => {
  it("validates reports by shape", async () => {
    const ok = { paymentId: 3, proof: { a: "0".repeat(128), b: "1".repeat(256), c: "a".repeat(128) }, code: "b".repeat(64) }
    const send = (v: unknown) => readJson(req({ "content-type": "application/json" }, JSON.stringify(v)), reportSchema, 4000)
    await expect(send(ok)).resolves.toMatchObject({ paymentId: 3 })
    await expect(send({ ...ok, code: "B".repeat(64) })).rejects.toMatchObject({ code: "invalid_input" })
    await expect(send({ ...ok, extra: 1 })).rejects.toMatchObject({ code: "invalid_input" })
    await expect(send({ ...ok, proof: { ...ok.proof, a: "0" } })).rejects.toMatchObject({ code: "invalid_input" })
    await expect(readJson(req({ "content-type": "text/plain" }, JSON.stringify(ok)), reportSchema)).rejects.toMatchObject({ code: "invalid_input" })
    await expect(readJson(req({ "content-type": "application/json" }, "{"), reportSchema)).rejects.toMatchObject({ code: "invalid_input" })
    await expect(readJson(req({ "content-type": "application/json" }, JSON.stringify(ok)), reportSchema, 100)).rejects.toMatchObject({ code: "invalid_input" })
    await expect(readJson(req({ "content-type": "application/json" }, JSON.stringify({ code: "short", commitment: "a".repeat(64) })), useInvitationSchema)).rejects.toMatchObject({ code: "invalid_input" })
  })
  it("ids in URLs are positive integers", () => {
    expect(paymentId("12")).toBe(12)
    for (const bad of ["0", "-1", "1.5", "abc", "99999999999", ""]) expect(() => paymentId(bad)).toThrow()
  })
  it("maps contract errors and hides everything else", async () => {
    expect(toApiError(new ContractError(16, "raise_hand")).code).toBe("already_reported")
    expect(toApiError(new ContractError(17, "raise_hand")).code).toBe("invalid_proof")
    expect(toApiError(new ContractError(13, "raise_hand")).code).toBe("too_late")
    expect(toApiError(new ContractError(11, "declare")).code).toBe("wrong_status")
    expect(toApiError(new ContractError(1, "get_payment")).code).toBe("not_found")
    expect(toApiError(new WebhookError("bad signature")).code).toBe("unauthorized")
    expect(toApiError(new FystackError("secret detail", 500)).code).toBe("network")
    const res = await guard(async () => {
      throw new Error("postgres://user:pass@host leaked")
    })
    expect(res.status).toBe(HTTP_STATUS.network)
    expect(JSON.stringify(await res.json())).toBe('{"error":"network"}')
  })
})
