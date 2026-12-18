import { after } from "next/server"
import { getEngine } from "../../../server/runtime"
import { guard, json, sameOrigin, readJson } from "../../../server/http"
import { createDemoSchema } from "../../../server/schemas"

export async function POST(req: Request) {
  return guard(async () => {
    sameOrigin(req)
    const input = await readJson(req, createDemoSchema)
    const engine = await getEngine()
    const made = await engine.createDemo(input)
    // The mailbox is created right away, to save time later.
    after(() => engine.drive(made.paymentId))
    return json(made)
  })
}
