import { join } from "node:path"
import { checkReport, createIdentity, createReport, groupRoot } from "@levanta/alarm"
import vk from "../../../packages/alarm/fixtures/vk.json"
import type { ServerConfig } from "./config"
import type { ProofsLike } from "./types"

export function createProofs(cfg: Pick<ServerConfig, "artifactsDir">): ProofsLike {
  const artifacts = { wasm: join(cfg.artifactsDir, "semaphore-10.wasm"), zkey: join(cfg.artifactsDir, "semaphore-10.zkey") }
  return {
    newIdentity: createIdentity,
    groupRoot,
    makeReport: (input) => createReport({ ...input, artifacts }),
    checkReport: ({ report, root, topic }) => checkReport({ report, root, topic, vk }),
  }
}
