CREATE TABLE "raffle_winners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raffle_id" uuid NOT NULL,
	"block_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"prize_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_participant_id" uuid NOT NULL,
	"draw_order" integer NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "raffle_winners_slot_unique" UNIQUE("slot_id"),
	CONSTRAINT "raffle_winners_event_participant_unique" UNIQUE("event_id","event_participant_id")
);
--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_raffle_id_raffles_id_fk" FOREIGN KEY ("raffle_id") REFERENCES "public"."raffles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_block_id_raffle_blocks_id_fk" FOREIGN KEY ("block_id") REFERENCES "public"."raffle_blocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_slot_id_raffle_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."raffle_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_prize_id_raffle_prizes_id_fk" FOREIGN KEY ("prize_id") REFERENCES "public"."raffle_prizes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_event_participant_id_event_participants_id_fk" FOREIGN KEY ("event_participant_id") REFERENCES "public"."event_participants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "raffle_winners_raffle_idx" ON "raffle_winners" USING btree ("raffle_id");--> statement-breakpoint
CREATE INDEX "raffle_winners_block_idx" ON "raffle_winners" USING btree ("block_id");