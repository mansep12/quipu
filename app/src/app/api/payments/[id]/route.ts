import { after, connection } from "next/server"
import { getEngine } from "../../../../server/runtime"
import { guard, json, paymentId } from "../../../../server/http"

export async function GET(_req: Request, ctx: RouteContext<"/api/payments/[id]">) {
  await connection() // never prerendered: it needs the database
  return guard(async () => {
    const id = paymentId((await ctx.params).id)
    const engine = await getEngine()
    const view = await engine.view(id)
    // A payment in progress moves forward whenever somebody looks at it.
    if (await engine.needsWork(id)) after(() => engine.drive(id))
    return json(view)
  })
}
