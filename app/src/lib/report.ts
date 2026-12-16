import { isMock } from "./api";
import { ARTIFACTS, type Report } from "./alarm";
import type { ReportRequest, ReportResponse } from "./worker/messages";

export function createReportInWorker(input: { secret: string; commitments: string[]; topic: string }): Promise<Report> {
  const worker = new Worker(new URL("./worker/report.worker.ts", import.meta.url), { type: "module" });
  return new Promise<Report>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<ReportResponse>) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data.report);
      else reject(new Error("report"));
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("report"));
    };
    const request: ReportRequest = { mock: isMock, ...input, artifacts: ARTIFACTS };
    worker.postMessage(request);
  });
}
