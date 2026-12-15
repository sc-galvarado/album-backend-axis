ALTER TABLE "raffle_blocks" ADD COLUMN "draw_mode" text DEFAULT 'completo' NOT NULL;--> statement-breakpoint
UPDATE "raffle_blocks" SET "draw_mode" = 'uno_a_uno' WHERE "one_by_one" = true;--> statement-breakpoint
ALTER TABLE "raffle_blocks" ADD CONSTRAINT "raffle_blocks_draw_mode_check" CHECK ("raffle_blocks"."draw_mode" in ('completo', 'uno_a_uno', 'cinco_a_cinco'));--> statement-breakpoint
ALTER TABLE "raffle_blocks" DROP COLUMN "one_by_one";