CREATE TABLE "withdrawal_attempts" (
	"payment_id" integer NOT NULL,
	"attempt" integer NOT NULL,
	"key" uuid NOT NULL,
	"withdrawal_id" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "withdrawal_attempts_payment_id_attempt_pk" PRIMARY KEY("payment_id","attempt")
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "withdrawal_attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "withdrawal_attempts" ADD CONSTRAINT "withdrawal_attempts_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;