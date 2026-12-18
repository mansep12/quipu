import { after } from "next/server"
import { getEngine } from "../../../../../server/runtime"
import { guard, json, sameOrigin, paymentId, requireOperator } from "../../../../../server/http"

export async function POST(req: Request, ctx: RouteContext<"/api/payments/[id]/deposit">) {
  return guard(async () => {
    sameOrigin(req)
    const engine = await getEngine()
    requireOperator(req, engine.cfg)
    const id = paymentId((await ctx.params).id)
    await engine.requestDeposit(id)
    after(() => engine.drive(id))
    return json({ ok: true })
  })
}
