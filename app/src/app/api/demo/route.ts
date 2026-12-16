import { after } from "next/server"
import { getEngine } from "../../../server/runtime"
import { guard, json, mutation } from "../../../server/http"

export async function POST(req: Request) {
  return guard(async () => {
    mutation(req)
    const engine = await getEngine()
    const made = await engine.createDemo()
    // The mailbox is created right away, to save time later.
    after(() => engine.drive(made.paymentId))
    return json(made)
  })
}
