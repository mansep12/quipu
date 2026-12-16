import { getEngine } from "../../../server/runtime"
import { guard, json, mutation, readJson } from "../../../server/http"
import { reportSchema } from "../../../server/schemas"

/** No session, no cookie, no identifier, no logging of the body. */
export async function POST(req: Request) {
  return guard(async () => {
    mutation(req)
    const input = await readJson(req, reportSchema)
    const engine = await getEngine()
    return json(await engine.report(input))
  })
}
