import { connection } from "next/server"
import { getEngine } from "../../../../../server/runtime"
import { guard, json, paymentId } from "../../../../../server/http"

export async function GET(_req: Request, ctx: RouteContext<"/api/groups/[id]/members">) {
  await connection() // never prerendered: it needs the database
  return guard(async () => {
    const id = paymentId((await ctx.params).id)
    const engine = await getEngine()
    return json({ commitments: await engine.members(id) })
  })
}
