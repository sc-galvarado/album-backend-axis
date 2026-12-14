ALTER TABLE "contacts" DROP CONSTRAINT "contacts_identidad_unique";--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "identidad_key" text GENERATED ALWAYS AS (upper(replace(replace(identidad, '-', ''), ' ', ''))) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_identidad_key_unique" UNIQUE("identidad_key");