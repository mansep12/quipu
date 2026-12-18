import { ARTIFACT_CACHE, ARTIFACTS } from "./alarm";

/** Downloads the proving files once, into Cache Storage, reporting progress from 0 to 1. */
export async function downloadArtifacts(onProgress: (fraction: number) => void): Promise<void> {
  const cache = await caches.open(ARTIFACT_CACHE);
  const urls = [ARTIFACTS.wasm, ARTIFACTS.zkey];
  const missing = (await Promise.all(urls.map(async (u) => ((await cache.match(u)) ? null : u)))).filter(
    (u): u is string => u !== null,
  );
  // Sizes of the official depth-10 artifacts, used when the server sends no length.
  const expected: Record<string, number> = { [ARTIFACTS.wasm]: 1_815_560, [ARTIFACTS.zkey]: 2_422_238 };
  const total = missing.reduce((s, u) => s + (expected[u] ?? 0), 0);
  let done = 0;
  for (const url of missing) {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error("download");
    const reader = res.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      done += value.length;
      onProgress(Math.min(done / total, 1));
    }
    await cache.put(url, new Response(new Blob(chunks), { headers: { "content-type": "application/octet-stream" } }));
  }
  onProgress(1);
}
