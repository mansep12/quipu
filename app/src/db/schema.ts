import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core"

/**
 * Only what the chain does not know. Nothing here links a report, a commitment or a join time to a person:
 * invitations keep a hash and a flag, and the member list is stored already shuffled.
 */
export const payments = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    kind: text("kind", { enum: ["demo", "real"] }).notNull(),
    serviceName: text("service_name").notNull(),
    companyName: text("company_name").notNull(),
    contractorName: text("contractor_name").notNull(),
    total: text("total").notNull(),
    wages: text("wages").notNull(),
    waitSeconds: integer("wait_seconds").notNull(),
    members: integer("members").notNull(),
    threshold: integer("threshold").notNull(),
    /** enrolling: list open. preparing: closed, group and payment being created. created: waiting for the deposit. live: collected, the contract decides. done: nothing left to do. */
    stage: text("stage", { enum: ["enrolling", "preparing", "created", "live", "done"] }).notNull().default("enrolling"),
    /** Commitments in their final order. Null while the list is open. */
    memberList: jsonb("member_list").$type<string[]>(),
    mailboxAddress: text("mailbox_address"),
    /** AES-256-GCM. Deleted as soon as lockMailbox succeeds. */
    mailboxSecretEnc: text("mailbox_secret_enc"),
    companyPayout: text("company_payout"),
    contractorPayout: text("contractor_payout"),
    /** Unix seconds, fixed before create_payment is first tried. */
    deadline: bigint("deadline", { mode: "number" }),
    contractGroupId: integer("contract_group_id"),
    contractPaymentId: integer("contract_payment_id"),
    /** Real payments: the operator asked for the Fystack withdrawal. */
    depositRequested: boolean("deposit_requested").notNull().default(false),
    /** The idempotency key of the current Fystack withdrawal attempt. A retry after a terminal failure gets a new one. */
    withdrawalKey: uuid("withdrawal_key").notNull().defaultRandom(),
    /** 0 for the first attempt; its step is `withdrawal`, the next ones `withdrawal:1`, ... */
    withdrawalAttempt: integer("withdrawal_attempt").notNull().default(0),
    withdrawalId: text("withdrawal_id"),
    withdrawalStatus: text("withdrawal_status"),
    withdrawalCheckedAt: timestamp("withdrawal_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("payments_contract_payment").on(t.contractPaymentId), index("payments_open").on(t.stage)],
)

/** Simulated members only: they are not people, so their secrets may be kept to raise their hands. */
export const simulatedMembers = pgTable(
  "simulated_members",
  {
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    commitment: text("commitment").notNull(),
    secret: text("secret").notNull(),
    /** Order in which simulated members raise their hand. */
    slot: integer("slot").notNull(),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.commitment] })],
)

/** Real members while the list is open. Emptied when the list closes. No time, no invitation reference. */
export const joined = pgTable(
  "joined",
  {
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    commitment: text("commitment").notNull(),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.commitment] })],
)

export const invitations = pgTable("invitations", {
  id: serial("id").primaryKey(),
  paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
  /** sha256 of the code. The code itself is never stored. */
  codeHash: text("code_hash").notNull().unique(),
  used: boolean("used").notNull().default(false),
})

/** Withdrawal attempts that failed at Fystack and were replaced by a new one. */
export const withdrawalAttempts = pgTable(
  "withdrawal_attempts",
  {
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    attempt: integer("attempt").notNull(),
    key: uuid("key").notNull(),
    withdrawalId: text("withdrawal_id").notNull(),
    status: text("status").notNull(),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.attempt] })],
)

/** One row per on-chain or Fystack action. The row is written before the action runs. */
export const steps = pgTable(
  "steps",
  {
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    state: text("state", { enum: ["intent", "done"] }).notNull(),
    /** Unix ms of the last attempt. 0 when the last attempt was refused before anything was sent. */
    intentAt: bigint("intent_at", { mode: "number" }).notNull(),
    txHash: text("tx_hash"),
    data: jsonb("data").$type<Record<string, unknown>>(),
    attempts: integer("attempts").notNull().default(0),
    /** Unix ms. Failed steps are not retried before this. */
    nextTryAt: bigint("next_try_at", { mode: "number" }).notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.name] })],
)

export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    paymentId: integer("payment_id").notNull().references(() => payments.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["created", "funded", "declared", "hand_raised", "frozen", "paid", "settled", "refunded"] }).notNull(),
    round: integer("round").notNull().default(0),
    txHash: text("tx_hash"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_payment").on(t.paymentId)],
)

/** Webhook deliveries already handled. */
export const webhookEvents = pgTable("webhook_events", {
  key: text("key").primaryKey(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
})

/** Global counters per minute. Never keyed by person or address. */
export const limits = pgTable(
  "limits",
  {
    bucket: text("bucket").notNull(),
    window: bigint("window", { mode: "number" }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.window] })],
)
