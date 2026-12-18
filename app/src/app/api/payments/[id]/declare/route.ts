import { after } from "next/server"
import { getEngine } from "../../../../../server/runtime"
import { guard, json, sameOrigin, paymentId, requireOperator } from "../../../../../server/http"

export async function POST(req: Request, ctx: RouteContext<"/api/payments/[id]/declare">) {
  return guard(async () => {
    sameOrigin(req)
    const engine = await getEngine()
    const id = paymentId((await ctx.params).id)
    // The demo is open to the visitor; a real payment answers to the operator only.
    if ((await engine.kindOf(id)) === "real") requireOperator(req, engine.cfg)
    const result = await engine.declare(id)
    after(() => engine.drive(id))
    return json(result)
  })
}
