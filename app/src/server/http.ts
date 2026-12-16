import { ContractError, FystackError, StellarError, UnknownOutcomeError, scrub } from "@levanta/payments"
import { z } from "zod"
import { checkSession, safeEqual, signSession } from "./crypto"
import { ApiError, HTTP_STATUS, toApiError } from "./errors"
import type { ServerConfig } from "./config"

export const OPERATOR_COOKIE = "levanta_operator"
const SESSION_MS = 12 * 3600_000

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } })

/** What may be logged about a failure: our own error texts are already scrubbed; for anything else (a database error can quote values) only its kind. */
function describe(e: unknown): string {
  if (e instanceof ContractError || e instanceof StellarError || e instanceof FystackError || e instanceof UnknownOutcomeError) return scrub(e.message)
  return e instanceof Error ? `${e.name} ${(e as { code?: string }).code ?? ""}`.trim() : "unknown"
}

/** Runs a route and turns any failure into `{ error }`. Messages never leave the server. */
export async function guard(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (e) {
    const err = toApiError(e)
    if (!(e instanceof ApiError)) console.error(`[levanta] route failed: ${describe(e)}`)
    return json({ error: err.code }, HTTP_STATUS[err.code])
  }
}

/**
 * Cross-site protection for routes that change state. Browsers always say where a POST comes from:
 * anything but our own origin is refused. Clients that send neither header are not browsers.
 */
export function sameOrigin(req: Request): void {
  const site = req.headers.get("sec-fetch-site")
  if (site && site !== "same-origin" && site !== "none") throw new ApiError("unauthorized")
  const origin = req.headers.get("origin")
  if (origin) {
    let host: string
    try {
      host = new URL(origin).host
    } catch {
      throw new ApiError("unauthorized")
    }
    if (host !== req.headers.get("host")) throw new ApiError("unauthorized")
  }
}

/** Parses a small JSON body. Only the shape of the error is kept: never the body. */
export async function readJson<S extends z.ZodType>(req: Request, schema: S, maxBytes = 4096): Promise<z.infer<S>> {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new ApiError("invalid_input")
  const text = await req.text()
  if (text.length > maxBytes) throw new ApiError("invalid_input")
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ApiError("invalid_input")
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new ApiError("invalid_input")
  return parsed.data
}

/** Routes with an empty body still must come from this site. */
export const mutation = (req: Request) => sameOrigin(req)

const idParam = z.string().regex(/^\d{1,9}$/).transform(Number).pipe(z.number().int().min(1))

/** A numeric id in a URL. Anything else is simply not found. */
export function paymentId(raw: string): number {
  const parsed = idParam.safeParse(raw)
  if (!parsed.success) throw new ApiError("not_found")
  return parsed.data
}

function cookieValue(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=")
    if (k === name) return v.join("=")
  }
  return undefined
}

export const isOperator = (req: Request, cfg: ServerConfig, now = Date.now()) => checkSession(cfg.operatorToken, cookieValue(req, OPERATOR_COOKIE), now)

export function requireOperator(req: Request, cfg: ServerConfig): void {
  if (!isOperator(req, cfg)) throw new ApiError("unauthorized")
}

export function operatorCookie(cfg: ServerConfig, now = Date.now()): string {
  const expires = now + SESSION_MS
  return `${OPERATOR_COOKIE}=${signSession(cfg.operatorToken, expires)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${cfg.secureCookies ? "; Secure" : ""}`
}

/** `Authorization: Bearer <CRON_SECRET>`, compared in constant time. */
export function requireCron(req: Request, cfg: ServerConfig): void {
  const header = req.headers.get("authorization") ?? ""
  const given = header.startsWith("Bearer ") ? header.slice(7) : ""
  if (!safeEqual(given, cfg.cronSecret)) throw new ApiError("unauthorized")
}

export { z }
