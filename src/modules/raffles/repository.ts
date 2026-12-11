import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { rafflePrizes, raffles, type RafflePrizeRow, type RaffleRow } from './schema.js';
import type { EstadoRifa } from './validators.js';

/** Una transacción de Drizzle. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Tx | typeof db;

/** Premios distintos y suma (la columna va calificada a mano: Drizzle la deja sin tabla y se confundiría con `p.id`) de cantidades (lugares) de cada rifa, en la misma consulta. */
const premiosCount = sql<number>`(select count(*) from raffle_prizes p where p.raffle_id = "raffles"."id")::int`;
const lugaresSum = sql<number>`(select coalesce(sum(p.quantity), 0) from raffle_prizes p where p.raffle_id = "raffles"."id")::int`;

export type RaffleWithStats = { raffle: RaffleRow; premios: number; lugares: number };

const withStats = { raffle: raffles, premios: premiosCount, lugares: lugaresSum };

/* ------------------------------- Rifas ------------------------------- */

export async function listRaffles(eventId: string): Promise<RaffleWithStats[]> {
    return db
        .select(withStats)
        .from(raffles)
        .where(eq(raffles.eventId, eventId))
        .orderBy(desc(raffles.createdAt), desc(raffles.id));
}

export async function findRaffleWithStats(raffleId: string, executor: Executor = db): Promise<RaffleWithStats | null> {
    const [row] = await executor.select(withStats).from(raffles).where(eq(raffles.id, raffleId)).limit(1);
    return row ?? null;
}

export async function findRaffle(raffleId: string): Promise<RaffleRow | null> {
    const [row] = await db.select().from(raffles).where(eq(raffles.id, raffleId)).limit(1);
    return row ?? null;
}

/** La rifa con el candado de fila: serializa los cambios del inventario de una misma rifa. */
export async function lockRaffle(tx: Tx, raffleId: string): Promise<RaffleRow | null> {
    const [row] = await tx.select().from(raffles).where(eq(raffles.id, raffleId)).limit(1).for('update');
    return row ?? null;
}

export async function insertRaffle(input: {
    eventId: string;
    name: string;
    description: string | null;
    raffleDate: string;
}): Promise<RaffleRow> {
    const [row] = await db.insert(raffles).values(input).returning();
    if (row === undefined) throw new Error('No se pudo crear la rifa');
    return row;
}

export async function updateRaffle(
    tx: Tx,
    raffleId: string,
    fields: Partial<{ name: string; description: string | null; raffleDate: string; status: EstadoRifa }>
): Promise<void> {
    await tx.update(raffles).set(fields).where(eq(raffles.id, raffleId));
}

/** Borra la rifa (los premios caen en cascada). */
export async function deleteRaffleRow(tx: Tx, raffleId: string): Promise<void> {
    await tx.delete(raffles).where(eq(raffles.id, raffleId));
}

/* ------------------------------- Premios ------------------------------- */

export async function listPrizes(raffleId: string, executor: Executor = db): Promise<RafflePrizeRow[]> {
    return executor
        .select()
        .from(rafflePrizes)
        .where(eq(rafflePrizes.raffleId, raffleId))
        .orderBy(asc(rafflePrizes.position));
}

export async function findPrize(prizeId: string, executor: Executor = db): Promise<RafflePrizeRow | null> {
    const [row] = await executor.select().from(rafflePrizes).where(eq(rafflePrizes.id, prizeId)).limit(1);
    return row ?? null;
}

export async function insertPrize(
    tx: Tx,
    input: { raffleId: string; name: string; quantity: number }
): Promise<RafflePrizeRow> {
    const [last] = await tx
        .select({ max: sql<number>`coalesce(max(${rafflePrizes.position}), 0)::int` })
        .from(rafflePrizes)
        .where(eq(rafflePrizes.raffleId, input.raffleId));
    const [row] = await tx
        .insert(rafflePrizes)
        .values({ ...input, position: (last?.max ?? 0) + 1 })
        .returning();
    if (row === undefined) throw new Error('No se pudo crear el premio');
    return row;
}

export async function updatePrize(
    tx: Tx,
    prizeId: string,
    fields: Partial<{ name: string; quantity: number; photoPath: string | null }>
): Promise<void> {
    if (Object.keys(fields).length === 0) return;
    await tx.update(rafflePrizes).set(fields).where(eq(rafflePrizes.id, prizeId));
}

export async function deletePrizeRow(tx: Tx, prizeId: string): Promise<void> {
    await tx.delete(rafflePrizes).where(eq(rafflePrizes.id, prizeId));
}

/**
 * Deja los premios de la rifa en el orden dado (posiciones 1..n). Primero pasa todas a negativo para no chocar con
 * la restricción única `(raffle_id, position)` mientras se renumera.
 */
export async function applyPrizeOrder(tx: Tx, raffleId: string, orderedIds: string[]): Promise<void> {
    await tx
        .update(rafflePrizes)
        .set({ position: sql`-${rafflePrizes.position}` })
        .where(eq(rafflePrizes.raffleId, raffleId));
    for (const [index, id] of orderedIds.entries()) {
        await tx
            .update(rafflePrizes)
            .set({ position: index + 1 })
            .where(and(eq(rafflePrizes.id, id), eq(rafflePrizes.raffleId, raffleId)));
    }
}
