/** Shapes shared by the screens and the API. See docs/INTERFACES.md. */
export type PaymentStatus = "created" | "funded" | "waiting" | "frozen" | "paid" | "settled" | "refunded";

export interface PaymentView {
  id: number;
  groupId: number;
  serviceName: string;
  companyName: string;
  contractorName: string;
  /** USDC, decimal strings */
  total: string;
  wages: string;
  status: PaymentStatus;
  /** Round of the current declaration; 0 before the first one. Maximum 3. */
  round: number;
  reports: number;
  threshold: number;
  members: number;
  /** ISO dates. waitEndsAt is null before the first declaration. */
  waitEndsAt: string | null;
  deadline: string;
  mailbox: string;
  contractUrl: string;
  /** True when the deposit did not come from a real Fystack withdrawal */
  simulatedDeposit: boolean;
  history: PaymentEvent[];
}

export interface PaymentEvent {
  kind: "created" | "funded" | "declared" | "hand_raised" | "frozen" | "paid" | "settled" | "refunded";
  at: string;
  round: number;
  /** stellar.expert link */
  txUrl: string;
}

export interface DemoCreated {
  paymentId: number;
  /** One invitation for the visitor; the other members are simulated */
  invitation: string;
}

export interface UseInvitationInput { code: string; commitment: string }
export interface UseInvitationResult { groupId: number; paymentId: number; threshold: number; members: number }

export interface ReportInput {
  paymentId: number;
  proof: { a: string; b: string; c: string };
  code: string;
}
export interface TxResult { txUrl: string }

export type ApiErrorCode = "invalid_input" | "not_found" | "wrong_status" | "too_late" | "already_reported" | "invalid_proof" | "invitation_used" | "busy" | "network";
export interface ApiError { error: ApiErrorCode }
