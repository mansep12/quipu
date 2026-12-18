/** The demo story, from docs/INTERFACES.md section 4. */
export const DEMO = {
  members: 22,
  threshold: 3,
  total: "100",
  wages: "70",
  waitSeconds: 120,
  deadlineSeconds: 30 * 60,
  /** Seconds after the first declaration at which the two simulated members raise their hand. */
  handsAfterSeconds: [7, 13],
  /** Per minute and at once, counted over all visitors. */
  perMinute: 10,
  open: 25,
  /** A demo nobody finishes stops counting as open after this long. */
  openForMs: 45 * 60_000,
} as const

export const NAMES = {
  service: "Aseo · diciembre 2026",
  company: "Hospital Los Aromos",
  contractor: "Limpiezas del Sur",
} as const

/** Real payments wait for a person to approve the withdrawal: this long, plus the waiting period. */
export const REAL_DEADLINE_SECONDS = 7 * 24 * 3600
export const MIN_MEMBERS = 10
export const MAX_MEMBERS = 1024

export const REPORTS_PER_MINUTE = 120
export const INVITATIONS_PER_MINUTE = 120
export const OPERATOR_LOGINS_PER_MINUTE = 20

/** Fystack statuses after which a withdrawal will never move money. Anything else, known or not, may still. */
export const WITHDRAWAL_FAILED = ["FAILED", "CANCELLED", "DENIED_BY_POLICY"]
