const EVERY_MS = 60_000

/** Payments move forward when somebody looks at them. This covers the ones nobody is watching, and those left half way by a restart. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PUBLIC_MOCK === "1") return
  const { getEngine } = await import("./server/runtime")
  const pass = async () => {
    const engine = await getEngine()
    await Promise.all((await engine.openPayments()).map((id) => engine.drive(id)))
  }
  setInterval(() => void pass().catch((e: unknown) => console.error(`[levanta] background pass failed: ${e instanceof Error ? e.name : "unknown"}`)), EVERY_MS)
}
