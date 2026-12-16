import { connection } from "next/server"
import { getEngine } from "../../../../server/runtime"
import { ApiError } from "../../../../server/errors"
import { guard, json } from "../../../../server/http"
import { invitationCodeSchema } from "../../../../server/schemas"

export async function GET(_req: Request, ctx: RouteContext<"/api/invitations/[code]">) {
  await connection() // never prerendered: it needs the database
  return guard(async () => {
    const code = invitationCodeSchema.safeParse((await ctx.params).code)
    if (!code.success) throw new ApiError("not_found")
    const engine = await getEngine()
    return json(await engine.previewInvitation(code.data))
  })
}
