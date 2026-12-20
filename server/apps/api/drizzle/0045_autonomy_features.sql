-- The features of this fork: the device floor, the autonomy records, and the vectors of the memories.
-- A database of an earlier build of this fork has the first three tables from its own migrations 0037 and 0038, so every
-- statement accepts a table that exists. Its old tables `memories`, `memory_vectors`, and `synced_settings` stay, with
-- their data, and nothing reads them.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "autonomy_record_fields" (
	"owner_id" text NOT NULL,
	"document_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"secret" boolean DEFAULT false NOT NULL,
	"revision" integer NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "autonomy_record_fields_pk" PRIMARY KEY("owner_id","document_id","key","revision")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "autonomy_records" (
	"owner_id" text NOT NULL,
	"document_id" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	CONSTRAINT "autonomy_records_pk" PRIMARY KEY("owner_id","document_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "device_floor" (
	"owner_id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"claimed_at" timestamp NOT NULL,
	"heartbeat_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "character_memory_vectors" (
	"owner_id" text NOT NULL,
	"document_id" text NOT NULL,
	"key" text NOT NULL,
	"revision" integer NOT NULL,
	"content_hash" text NOT NULL,
	"model" text NOT NULL,
	"embedding" vector(256) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "character_memory_vectors_pk" PRIMARY KEY("owner_id","document_id","key")
);
--> statement-breakpoint
-- A database of an earlier build of this fork has the table without the column, and it has the constraint already.
ALTER TABLE "autonomy_record_fields" ADD COLUMN IF NOT EXISTS "secret" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "autonomy_record_fields" DROP CONSTRAINT IF EXISTS "autonomy_record_fields_document_fk";--> statement-breakpoint
ALTER TABLE "autonomy_record_fields" ADD CONSTRAINT "autonomy_record_fields_document_fk" FOREIGN KEY ("owner_id","document_id") REFERENCES "public"."autonomy_records"("owner_id","document_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "character_memory_vectors" ADD CONSTRAINT "character_memory_vectors_document_fk" FOREIGN KEY ("owner_id","document_id") REFERENCES "public"."character_memories"("owner_id","document_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "character_memory_vectors_owner_document_idx" ON "character_memory_vectors" USING btree ("owner_id","document_id");
