const STROOPS = 10_000_000n

/** "12.5" -> 125000000n. Up to 7 decimals, no sign, no exponent. */
export function toStroops(amount: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount)
  if (!m) throw new RangeError(`invalid amount: ${JSON.stringify(amount)}`)
  return BigInt(m[1]!) * STROOPS + BigInt((m[2] ?? "").padEnd(7, "0"))
}

/** 125000000n -> "12.5". Never prints trailing zeros. */
export function fromStroops(stroops: bigint): string {
  if (stroops < 0n) throw new RangeError("negative amount")
  const whole = stroops / STROOPS
  const frac = (stroops % STROOPS).toString().padStart(7, "0").replace(/0+$/, "")
  return frac ? `${whole}.${frac}` : `${whole}`
}

/** Accepts the longer zero-padded decimals some APIs return ("100.00000000"). */
export function normalizeAmount(amount: string): string {
  return fromStroops(toStroops(amount.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")))
}
