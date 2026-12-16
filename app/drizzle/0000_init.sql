CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"payment_id" integer NOT NULL,
	"kind" text NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"tx_hash" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" serial PRIMARY KEY NOT NULL,
	"payment_id" integer NOT NULL,
	"code_hash" text NOT NULL,
	"used" boolean DEFAULT false NOT NULL,
	CONSTRAINT "invitations_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "joined" (
	"payment_id" integer NOT NULL,
	"commitment" text NOT NULL,
	CONSTRAINT "joined_payment_id_commitment_pk" PRIMARY KEY("payment_id","commitment")
);
--> statement-breakpoint
CREATE TABLE "limits" (
	"bucket" text NOT NULL,
	"window" bigint NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "limits_bucket_window_pk" PRIMARY KEY("bucket","window")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"service_name" text NOT NULL,
	"company_name" text NOT NULL,
	"contractor_name" text NOT NULL,
	"total" text NOT NULL,
	"wages" text NOT NULL,
	"wait_seconds" integer NOT NULL,
	"members" integer NOT NULL,
	"threshold" integer NOT NULL,
	"stage" text DEFAULT 'enrolling' NOT NULL,
	"member_list" jsonb,
	"mailbox_address" text,
	"mailbox_secret_enc" text,
	"company_payout" text,
	"contractor_payout" text,
	"deadline" bigint,
	"contract_group_id" integer,
	"contract_payment_id" integer,
	"deposit_requested" boolean DEFAULT false NOT NULL,
	"withdrawal_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"withdrawal_id" text,
	"withdrawal_status" text,
	"withdrawal_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "simulated_members" (
	"payment_id" integer NOT NULL,
	"commitment" text NOT NULL,
	"secret" text NOT NULL,
	"slot" integer NOT NULL,
	CONSTRAINT "simulated_members_payment_id_commitment_pk" PRIMARY KEY("payment_id","commitment")
);
--> statement-breakpoint
CREATE TABLE "steps" (
	"payment_id" integer NOT NULL,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"intent_at" bigint NOT NULL,
	"tx_hash" text,
	"data" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_try_at" bigint DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "steps_payment_id_name_pk" PRIMARY KEY("payment_id","name")
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"key" text PRIMARY KEY NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "joined" ADD CONSTRAINT "joined_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "simulated_members" ADD CONSTRAINT "simulated_members_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_payment" ON "events" USING btree ("payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_contract_payment" ON "payments" USING btree ("contract_payment_id");--> statement-breakpoint
CREATE INDEX "payments_open" ON "payments" USING btree ("stage");