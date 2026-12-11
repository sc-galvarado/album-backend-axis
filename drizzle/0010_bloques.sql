CREATE TYPE "public"."raffle_block_status" AS ENUM('pendiente', 'sorteado');--> statement-breakpoint
CREATE TABLE "raffle_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raffle_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"status" "raffle_block_status" DEFAULT 'pendiente' NOT NULL,
	"drawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "raffle_blocks_raffle_position_unique" UNIQUE("raffle_id","position")
);
--> statement-breakpoint
CREATE TABLE "raffle_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raffle_id" uuid NOT NULL,
	"prize_id" uuid NOT NULL,
	"block_id" uuid
);
--> statement-breakpoint
ALTER TABLE "raffle_blocks" ADD CONSTRAINT "raffle_blocks_raffle_id_raffles_id_fk" FOREIGN KEY ("raffle_id") REFERENCES "public"."raffles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_slots" ADD CONSTRAINT "raffle_slots_raffle_id_raffles_id_fk" FOREIGN KEY ("raffle_id") REFERENCES "public"."raffles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_slots" ADD CONSTRAINT "raffle_slots_prize_id_raffle_prizes_id_fk" FOREIGN KEY ("prize_id") REFERENCES "public"."raffle_prizes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_slots" ADD CONSTRAINT "raffle_slots_block_id_raffle_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."raffle_blocks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "raffle_slots_raffle_idx" ON "raffle_slots" USING btree ("raffle_id");--> statement-breakpoint
CREATE INDEX "raffle_slots_prize_idx" ON "raffle_slots" USING btree ("prize_id");--> statement-breakpoint
CREATE INDEX "raffle_slots_block_idx" ON "raffle_slots" USING btree ("block_id");--> statement-breakpoint
INSERT INTO "raffle_slots" ("raffle_id", "prize_id") SELECT p."raffle_id", p."id" FROM "raffle_prizes" p CROSS JOIN LATERAL generate_series(1, p."quantity") WHERE NOT EXISTS (SELECT 1 FROM "raffle_slots" s WHERE s."prize_id" = p."id");
