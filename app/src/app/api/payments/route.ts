import { after } from "next/server"
import { getEngine } from "../../../server/runtime"
import { guard, json, mutation, readJson, requireOperator } from "../../../server/http"
import { createPaymentSchema } from "../../../server/schemas"

export async function POST(req: Request) {
  return guard(async () => {
    mutation(req)
    const engine = await getEngine()
    requireOperator(req, engine.cfg)
    const made = await engine.createPayment(await readJson(req, createPaymentSchema))
    after(() => engine.drive(made.paymentId))
    return json(made)
  })
}
