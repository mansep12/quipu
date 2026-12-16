import type { Artifacts } from "@levanta/alarm";

export type { Artifacts, Identity, Report } from "@levanta/alarm";

/** Loaded on demand: it pulls the proving library, which only the join and report steps need. */
export const loadAlarm = () => import("@levanta/alarm");

export const ARTIFACTS: Artifacts = { wasm: "/semaphore/semaphore-10.wasm", zkey: "/semaphore/semaphore-10.zkey" };
export const ARTIFACT_CACHE = "levanta-artifacts-v1";

export function randomHex(bytes: number): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
