import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto"

/** AES-256-GCM key from MAILBOX_KEY (or FUNDER_SECRET when it is not set), via HKDF-SHA256. */
const mailboxKey = (source: string) => Buffer.from(hkdfSync("sha256", source, "levanta/mailbox/v1", "aes-256-gcm", 32))

/** The payment id is authenticated too, so a stored secret cannot be moved to another payment. */
export function encryptSecret(source: string, paymentId: number, plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", mailboxKey(source), iv)
  cipher.setAAD(Buffer.from(`payment:${paymentId}`))
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return ["v1", iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".")
}

export function decryptSecret(source: string, paymentId: number, stored: string): string {
  const [version, iv, tag, body] = stored.split(".")
  if (version !== "v1" || !iv || !tag || !body) throw new Error("unreadable mailbox secret")
  const decipher = createDecipheriv("aes-256-gcm", mailboxKey(source), Buffer.from(iv, "base64url"))
  decipher.setAAD(Buffer.from(`payment:${paymentId}`))
  decipher.setAuthTag(Buffer.from(tag, "base64url"))
  return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8")
}

export const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex")

/** Compares secrets of any length in constant time. */
export function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest()
  const y = createHash("sha256").update(b).digest()
  return timingSafeEqual(x, y)
}

/** 128 random bits, URL safe. */
export const newInvitationCode = () => randomBytes(16).toString("base64url")

/** Operator session: `expiry.signature`, signed with the operator token. Stateless, so any process can check it. */
export function signSession(token: string, expiresAt: number): string {
  return `${expiresAt}.${createHmac("sha256", token).update(`operator:${expiresAt}`).digest("base64url")}`
}
export function checkSession(token: string, cookie: string | undefined, now: number): boolean {
  if (!cookie) return false
  const [exp] = cookie.split(".")
  const expiresAt = Number(exp)
  if (!Number.isInteger(expiresAt) || expiresAt < now) return false
  return safeEqual(cookie, signSession(token, expiresAt))
}

/** Uniform shuffle with a cryptographic source (Fisher-Yates). */
export function shuffle<T>(items: T[]): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}
