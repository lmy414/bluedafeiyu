ALTER TABLE "videos" ADD COLUMN "evidence_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "evidence_retry_at" timestamp with time zone;