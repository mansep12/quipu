import { after } from "next/server"
import { getEngine } from "../../../../server/runtime"
import { guard, json } from "../../../../server/http"

export async function POST(req: Request) {
  return guard(async () => {
    const raw = await req.text()
    if (raw.length > 100_000) return json({ error: "invalid_input" }, 400)
    const engine = await getEngine()
    const id = await engine.webhook(raw, Object.fromEntries(req.headers))
    if (id !== null) after(() => engine.drive(id))
    return json({ ok: true })
  })
}
