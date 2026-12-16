import { after, connection } from "next/server"
import { getEngine } from "../../../../server/runtime"
import { guard, json, requireCron } from "../../../../server/http"

export async function GET(req: Request) {
  await connection() // never prerendered: it needs the database
  return guard(async () => {
    const engine = await getEngine()
    requireCron(req, engine.cfg)
    const ids = await engine.openPayments()
    after(async () => {
      await Promise.all(ids.map((id) => engine.drive(id)))
    })
    return json({ open: ids.length })
  })
}
