// The subset of @levanta/alarm the browser uses (docs/INTERFACES.md section 2).
// The package is being written in parallel, so it is loaded through this type.
export interface Identity { secret: string; commitment: string }
export interface Report { proof: { a: string; b: string; c: string }; code: string }
export interface Artifacts { wasm: string; zkey: string }
export interface AlarmModule {
  createIdentity(): Identity;
  createReport(input: { secret: string; commitments: string[]; topic: string; artifacts: Artifacts }): Promise<Report>;
}

export const loadAlarm = async () => (await import("@levanta/alarm")) as unknown as AlarmModule;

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
