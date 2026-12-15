import { check, date, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { eventParticipants, events } from '../core/index.js';

/** Estados de un sorteo: `borrador` (se arma), `abierto` (se puede sortear) y `cerrado` (solo resultados). */
export const raffleStatus = pgEnum('raffle_status', ['borrador', 'abierto', 'cerrado']);

/**
 * Sorteos de un evento. `ON DELETE RESTRICT`: con sorteos no se borra el evento (Core ya traduce el error de clave
 * foránea al `409` de siempre, sin importar este módulo).
 */
export const raffles = pgTable(
    'raffles',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        eventId: uuid('event_id')
            .notNull()
            .references(() => events.id, { onDelete: 'restrict' }),
        name: text('name').notNull(),
        description: text('description'),
        raffleDate: date('raffle_date', { mode: 'string' }).notNull(),
        status: raffleStatus('status').notNull().default('borrador'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date())
    },
    (table) => [index('raffles_event_created_idx').on(table.eventId, table.createdAt.desc(), table.id.desc())]
);

export type RaffleRow = typeof raffles.$inferSelect;

/**
 * Inventario de premios de un sorteo. `position` es 1..n sin huecos (único por sorteo). `photo_path` es relativo a
 * `UPLOADS_DIR` (`raffles/<sorteo>/<premio>-<versión>.jpg`).
 */
export const rafflePrizes = pgTable(
    'raffle_prizes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        raffleId: uuid('raffle_id')
            .notNull()
            .references(() => raffles.id, { onDelete: 'cascade' }),
        name: text('name').notNull(),
        quantity: integer('quantity').notNull(),
        position: integer('position').notNull(),
        photoPath: text('photo_path'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [
        unique('raffle_prizes_raffle_position_unique').on(table.raffleId, table.position),
        check('raffle_prizes_quantity_positive', sql`${table.quantity} >= 1`)
    ]
);

export type RafflePrizeRow = typeof rafflePrizes.$inferSelect;

/** Estados de un bloque: `pendiente` (se puede cambiar) o `sorteado` (intocable). */
export const blockStatus = pgEnum('raffle_block_status', ['pendiente', 'sorteado']);

export const DRAW_MODES = ['completo', 'uno_a_uno', 'cinco_a_cinco'] as const;
export type DrawMode = (typeof DRAW_MODES)[number];

/** Bloques de un sorteo: conjuntos de lugares que se sortean juntos. `position` es 1..n, único por sorteo. */
export const raffleBlocks = pgTable(
    'raffle_blocks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        raffleId: uuid('raffle_id')
            .notNull()
            .references(() => raffles.id, { onDelete: 'cascade' }),
        position: integer('position').notNull(),
        status: blockStatus('status').notNull().default('pendiente'),
        drawnAt: timestamp('drawn_at', { withTimezone: true }),
        /** Cómo se sortea: todo junto (`completo`), de a un lugar (`uno_a_uno`) o de a 5 (`cinco_a_cinco`). */
        drawMode: text('draw_mode', { enum: DRAW_MODES }).notNull().default('completo'),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [
        unique('raffle_blocks_raffle_position_unique').on(table.raffleId, table.position),
        check('raffle_blocks_draw_mode_check', sql`${table.drawMode} in ('completo', 'uno_a_uno', 'cinco_a_cinco')`)
    ]
);

export type RaffleBlockRow = typeof raffleBlocks.$inferSelect;

/**
 * Un lugar por unidad de cada premio (`raffle_prizes.quantity` = cantidad de lugares del premio). `block_id` nulo
 * quiere decir "sin asignar". Borrar un bloque pendiente deja sus lugares sin asignar (`set null`).
 */
export const raffleSlots = pgTable(
    'raffle_slots',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        raffleId: uuid('raffle_id')
            .notNull()
            .references(() => raffles.id, { onDelete: 'cascade' }),
        prizeId: uuid('prize_id')
            .notNull()
            .references(() => rafflePrizes.id, { onDelete: 'cascade' }),
        blockId: uuid('block_id').references((): AnyPgColumn => raffleBlocks.id, { onDelete: 'set null' })
    },
    (table) => [
        index('raffle_slots_raffle_idx').on(table.raffleId),
        index('raffle_slots_prize_idx').on(table.prizeId),
        index('raffle_slots_block_idx').on(table.blockId)
    ]
);

export type RaffleSlotRow = typeof raffleSlots.$inferSelect;

/**
 * Ganadores del sorteo: uno por lugar sorteado (`slot_id` único). `(event_id, event_participant_id)` es único: un
 * participante gana a lo sumo un premio por evento. `on delete restrict` en el participante: Core no deja quitar
 * de la lista a un ganador (traduce la FK al `409`). `draw_order` es el orden de salida de la bola (1..N).
 */
export const raffleWinners = pgTable(
    'raffle_winners',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        raffleId: uuid('raffle_id')
            .notNull()
            .references(() => raffles.id, { onDelete: 'cascade' }),
        blockId: uuid('block_id')
            .notNull()
            .references(() => raffleBlocks.id, { onDelete: 'cascade' }),
        slotId: uuid('slot_id')
            .notNull()
            .references(() => raffleSlots.id, { onDelete: 'cascade' }),
        prizeId: uuid('prize_id')
            .notNull()
            .references(() => rafflePrizes.id, { onDelete: 'cascade' }),
        eventId: uuid('event_id')
            .notNull()
            .references(() => events.id, { onDelete: 'restrict' }),
        eventParticipantId: uuid('event_participant_id')
            .notNull()
            .references(() => eventParticipants.id, { onDelete: 'restrict' }),
        drawOrder: integer('draw_order').notNull(),
        drawnAt: timestamp('drawn_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [
        unique('raffle_winners_slot_unique').on(table.slotId),
        unique('raffle_winners_event_participant_unique').on(table.eventId, table.eventParticipantId),
        index('raffle_winners_raffle_idx').on(table.raffleId),
        index('raffle_winners_block_idx').on(table.blockId)
    ]
);

export type RaffleWinnerRow = typeof raffleWinners.$inferSelect;
