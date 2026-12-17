import type {
  ApiError,
  CreateDemoInput,
  CreatePaymentInput,
  DemoCreated,
  InvitationPreview,
  PaymentCreated,
  GroupMembers,
  PaymentView,
  RaisedHands,
  ReportInput,
  TxResult,
  UseInvitationInput,
  UseInvitationResult,
} from "./types";
import { ApiFailure } from "./errors";
import { mockApi } from "./mock";

/** One function per route in docs/INTERFACES.md section 4. */
export interface Api {
  createDemo(input: CreateDemoInput): Promise<DemoCreated>;
  /** Operator only */
  createPayment(input: CreatePaymentInput): Promise<PaymentCreated>;
  /** Operator only: asks Fystack to send the deposit to the mailbox */
  requestDeposit(paymentId: number): Promise<void>;
  /** Exchanges the operator token for an httpOnly cookie */
  operatorLogin(token: string): Promise<void>;
  getPayment(id: number): Promise<PaymentView>;
  getMembers(groupId: number): Promise<GroupMembers>;
  getHands(paymentId: number): Promise<RaisedHands>;
  getInvitation(code: string): Promise<InvitationPreview>;
  useInvitation(input: UseInvitationInput): Promise<UseInvitationResult>;
  declare(paymentId: number): Promise<TxResult>;
  settle(paymentId: number): Promise<TxResult>;
  sendReport(input: ReportInput): Promise<TxResult>;
  /** Server to server; here only so the client covers every route. */
  fystackWebhook(rawBody: string, headers: Record<string, string>): Promise<void>;
  advanceJobs(): Promise<void>;
}

export { ApiFailure };

export const isMock = process.env.NEXT_PUBLIC_MOCK === "1";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
      cache: "no-store",
    });
  } catch {
    throw new ApiFailure("network");
  }
  const body = (await res.json().catch(() => null)) as T | ApiError | null;
  if (!res.ok) {
    const code = body && typeof body === "object" && "error" in body ? body.error : "network";
    throw new ApiFailure(code);
  }
  return body as T;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

const realApi: Api = {
  createDemo: (input) => post("/api/demo", input),
  createPayment: (input) => post("/api/payments", input),
  requestDeposit: async (paymentId) => {
    await post(`/api/payments/${paymentId}/deposit`);
  },
  operatorLogin: async (token) => {
    await post("/api/operator", { token });
  },
  getPayment: (id) => call(`/api/payments/${id}`),
  getMembers: (groupId) => call(`/api/groups/${groupId}/members`),
  getHands: (paymentId) => call(`/api/payments/${paymentId}/hands`),
  getInvitation: (code) => call(`/api/invitations/${encodeURIComponent(code)}`),
  useInvitation: (input) => post("/api/invitations/use", input),
  declare: (paymentId) => post(`/api/payments/${paymentId}/declare`),
  settle: (paymentId) => post(`/api/payments/${paymentId}/settle`),
  sendReport: (input) => post("/api/reports", input),
  fystackWebhook: async (rawBody, headers) => {
    await call("/api/webhooks/fystack", { method: "POST", body: rawBody, headers });
  },
  advanceJobs: async () => {
    await call("/api/jobs/advance");
  },
};

export const api: Api = isMock ? mockApi : realApi;
