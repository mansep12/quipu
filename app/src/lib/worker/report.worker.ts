// Builds the anonymous report off the main thread, so the screen stays responsive.
import { ARTIFACT_CACHE, loadAlarm, randomHex, sha256Hex, type Artifacts, type Report } from "../alarm";
import type { ReportRequest, ReportResponse } from "./messages";

async function cachedArtifacts(artifacts: Artifacts): Promise<Artifacts> {
  const cache = await caches.open(ARTIFACT_CACHE);
  const local = async (url: string) => {
    const hit = await cache.match(url);
    return hit ? URL.createObjectURL(await hit.blob()) : url;
  };
  return { wasm: await local(artifacts.wasm), zkey: await local(artifacts.zkey) };
}

async function stubReport(secret: string, topic: string): Promise<Report> {
  await new Promise((r) => setTimeout(r, 600 + Math.random() * 3000));
  return {
    proof: { a: randomHex(64), b: randomHex(128), c: randomHex(64) },
    code: await sha256Hex(`code:${secret}:${topic}`),
  };
}

self.onmessage = async (event: MessageEvent<ReportRequest>) => {
  const { mock, secret, commitments, topic, artifacts } = event.data;
  let response: ReportResponse;
  try {
    const report = mock
      ? await stubReport(secret, topic)
      : await (await loadAlarm()).createReport({ secret, commitments, topic, artifacts: await cachedArtifacts(artifacts) });
    response = { ok: true, report };
  } catch {
    response = { ok: false };
  }
  self.postMessage(response);
};
