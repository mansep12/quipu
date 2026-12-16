import type { Artifacts, Report } from "../alarm";

export interface ReportRequest {
  mock: boolean;
  secret: string;
  commitments: string[];
  topic: string;
  artifacts: Artifacts;
}
export type ReportResponse = { ok: true; report: Report } | { ok: false };
