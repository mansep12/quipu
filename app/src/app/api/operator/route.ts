import { getEngine } from "../../../server/runtime"
import { ApiError } from "../../../server/errors"
import { safeEqual } from "../../../server/crypto"
import { guard, json, sameOrigin, operatorCookie, readJson } from "../../../server/http"
import { operatorSchema } from "../../../server/schemas"

export async function POST(req: Request) {
  return guard(async () => {
    sameOrigin(req)
    const engine = await getEngine()
    if (!(await engine.allowOperatorAttempt())) throw new ApiError("busy")
    const { token } = await readJson(req, operatorSchema)
    if (!safeEqual(token, engine.cfg.operatorToken)) throw new ApiError("unauthorized")
    return json({ ok: true }, 200, { "set-cookie": operatorCookie(engine.cfg) })
  })
}
