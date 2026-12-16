import { existsSync } from "node:fs"
import { resolve } from "node:path"

/** Next only reads env files from app/. The shared file lives at the repository root; real environment variables win over it. */
const root = resolve(process.cwd(), "../.env.local")
if (existsSync(root)) process.loadEnvFile(root)
