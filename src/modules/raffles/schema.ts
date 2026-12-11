import { check, date, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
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
