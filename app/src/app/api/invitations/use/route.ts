import { after } from "next/server"
import { getEngine } from "../../../../server/runtime"
import { guard, json, sameOrigin, readJson } from "../../../../server/http"
import { useInvitationSchema } from "../../../../server/schemas"

export async function POST(req: Request) {
  return guard(async () => {
    sameOrigin(req)
    const input = await readJson(req, useInvitationSchema)
    const engine = await getEngine()
    const joined = await engine.useInvitation(input.code, input.commitment)
    // When this was the last place, the group and the payment are created next.
    after(() => engine.drive(joined.paymentId))
    return json(joined)
  })
}
