/** Shapes shared by the screens and the API. See docs/INTERFACES.md. */
/**
 * enrolling: people are still joining, nothing is on the network yet.
 * preparing: the list is closed and the group, mailbox and payment are being created.
 * created: waiting for the deposit. The rest mirrors the contract.
 */
export type PaymentStatus = "enrolling" | "preparing" | "created" | "funded" | "waiting" | "frozen" | "paid" | "settled" | "refunded";

export interface PaymentView {
  /** App id, used in every URL. The contract has its own id. */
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
  /** Members who are not people: the demo keeps their keys on the server */
  simulatedMembers: number;
  /** People who already joined the list; equals members once it is closed */
  enrolled: number;
  /** Waiting period of each declaration, in seconds */
  waitSeconds: number;
  /** Hex topic of the current round (what a report must be made for); "" before the first declaration */
  topic: string;
  /** ISO dates. waitEndsAt is null before the first declaration. */
  waitEndsAt: string | null;
  deadline: string | null;
  /** null until the mailbox is ready and locked */
  mailbox: string | null;
  contractUrl: string;
  /** True when the deposit did not come from a real Fystack withdrawal */
  simulatedDeposit: boolean;
  /** Only for real deposits: where the Fystack withdrawal is */
  withdrawal: "none" | "waiting_approval" | "sending" | "done" | "failed";
  history: PaymentEvent[];
}

export interface PaymentEvent {
  kind: "created" | "funded" | "declared" | "hand_raised" | "frozen" | "paid" | "settled" | "refunded";
  at: string;
  round: number;
  /** stellar.expert link */
  txUrl: string;
}

/** GET /api/groups/:id/members */
export interface GroupMembers { commitments: string[] }

/** POST /api/demo. With fewer than 3 people, simulated members raise the missing hands in round 1. */
export interface CreateDemoInput { people: number }
export interface DemoCreated {
  paymentId: number;
  /** One per real person; the other members are simulated */
  invitations: string[];
}

/** GET /api/payments/:id/hands: what the network kept of each report, read from its transaction */
export interface RaisedHand {
  at: string;
  round: number;
  txUrl: string;
  /** null when the transaction could not be read right now */
  onNetwork: { sender: string; feePayer: string; code: string } | null;
}
export interface RaisedHands { hands: RaisedHand[] }

export interface UseInvitationInput { code: string; commitment: string }
export interface UseInvitationResult { groupId: number; paymentId: number; threshold: number; members: number }

export interface ReportInput {
  paymentId: number;
  proof: { a: string; b: string; c: string };
  code: string;
}
export interface TxResult { txUrl: string }

/** GET /api/invitations/:code, before joining */
export interface InvitationPreview { paymentId: number; threshold: number; members: number; used: boolean }

/** POST /api/payments, operator only */
export interface CreatePaymentInput { total: string; wages: string; waitSeconds: number; realPeople: number }
export interface PaymentCreated { paymentId: number; invitations: string[] }

export type ApiErrorCode = "invalid_input" | "not_found" | "wrong_status" | "too_late" | "already_reported" | "invalid_proof" | "invitation_used" | "list_closed" | "unauthorized" | "busy" | "network";
export interface ApiError { error: ApiErrorCode }
