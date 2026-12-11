import { check, date, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { events } from '../core/index.js';

/** Estados de una rifa: `borrador` (se arma), `abierta` (se puede sortear) y `cerrada` (solo resultados). */
export const raffleStatus = pgEnum('raffle_status', ['borrador', 'abierta', 'cerrada']);

/**
 * Rifas de un evento. `ON DELETE RESTRICT`: con rifas no se borra el evento (Core ya traduce el error de clave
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
 * Inventario de premios de una rifa. `position` es 1..n sin huecos (único por rifa). `photo_path` es relativo a
 * `UPLOADS_DIR` (`raffles/<rifa>/<premio>-<versión>.jpg`).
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

/** Bloques de una rifa: conjuntos de lugares que se sortean juntos. `position` es 1..n, único por rifa. */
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
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
    },
    (table) => [unique('raffle_blocks_raffle_position_unique').on(table.raffleId, table.position)]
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
