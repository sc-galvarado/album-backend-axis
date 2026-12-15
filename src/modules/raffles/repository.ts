import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import {
    rafflePrizes,
    raffleBlocks,
    raffleSlots,
    raffleWinners,
    raffles,
    type RaffleBlockRow,
    type RafflePrizeRow,
    type RaffleRow,
    type RaffleSlotRow,
    type DrawMode,
    type RaffleWinnerRow
} from './schema.js';
import type { EstadoSorteo } from './validators.js';

/** Una transacción de Drizzle. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = Tx | typeof db;

/** Premios distintos y suma (la columna va calificada a mano: Drizzle la deja sin tabla y se confundiría con `p.id`) de cantidades (lugares) de cada sorteo, en la misma consulta. */
const premiosCount = sql<number>`(select count(*) from raffle_prizes p where p.raffle_id = "raffles"."id")::int`;
const lugaresSum = sql<number>`(select coalesce(sum(p.quantity), 0) from raffle_prizes p where p.raffle_id = "raffles"."id")::int`;

export type RaffleWithStats = { raffle: RaffleRow; premios: number; lugares: number };

const withStats = { raffle: raffles, premios: premiosCount, lugares: lugaresSum };

/* ------------------------------- Sorteos ------------------------------- */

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

/** El sorteo con el candado de fila: serializa los cambios del inventario de un mismo sorteo. */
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
    if (row === undefined) throw new Error('No se pudo crear el sorteo');
    return row;
}

export async function updateRaffle(
    tx: Tx,
    raffleId: string,
    fields: Partial<{ name: string; description: string | null; raffleDate: string; status: EstadoSorteo }>
): Promise<void> {
    await tx.update(raffles).set(fields).where(eq(raffles.id, raffleId));
}

/** Borra el sorteo (los premios caen en cascada). */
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
 * Deja los premios del sorteo en el orden dado (posiciones 1..n). Primero pasa todas a negativo para no chocar con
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

/* ------------------------------- Lugares ------------------------------- */

export type SlotCounts = { enBloques: number; libres: number };

/** Lugares de cada premio del sorteo: cuántos están en un bloque y cuántos sin asignar. */
export async function slotCountsByPrize(raffleId: string, executor: Executor = db): Promise<Map<string, SlotCounts>> {
    const rows = await executor
        .select({
            prizeId: raffleSlots.prizeId,
            enBloques: sql<number>`(count(*) filter (where ${raffleSlots.blockId} is not null))::int`,
            libres: sql<number>`(count(*) filter (where ${raffleSlots.blockId} is null))::int`
        })
        .from(raffleSlots)
        .where(eq(raffleSlots.raffleId, raffleId))
        .groupBy(raffleSlots.prizeId);
    return new Map(rows.map((row) => [row.prizeId, { enBloques: row.enBloques, libres: row.libres }]));
}

/** Todos los lugares del sorteo, agrupados por el orden del inventario (posición del premio y después el id). */
export async function listSlots(raffleId: string, executor: Executor = db): Promise<RaffleSlotRow[]> {
    const rows = await executor
        .select({ slot: raffleSlots })
        .from(raffleSlots)
        .innerJoin(rafflePrizes, eq(rafflePrizes.id, raffleSlots.prizeId))
        .where(eq(raffleSlots.raffleId, raffleId))
        .orderBy(asc(rafflePrizes.position), asc(raffleSlots.id));
    return rows.map((row) => row.slot);
}

export async function findSlot(slotId: string, executor: Executor = db): Promise<RaffleSlotRow | null> {
    const [row] = await executor.select().from(raffleSlots).where(eq(raffleSlots.id, slotId)).limit(1);
    return row ?? null;
}

export async function insertSlots(tx: Tx, raffleId: string, prizeId: string, amount: number): Promise<void> {
    if (amount <= 0) return;
    await tx.insert(raffleSlots).values(Array.from({ length: amount }, () => ({ raffleId, prizeId })));
}

/** Cuántos lugares del premio están sin asignar. */
export async function countFreeSlots(tx: Tx, prizeId: string): Promise<number> {
    const [row] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(raffleSlots)
        .where(and(eq(raffleSlots.prizeId, prizeId), isNull(raffleSlots.blockId)));
    return row?.total ?? 0;
}

/** Borra `amount` lugares sin asignar del premio. */
export async function deleteFreeSlots(tx: Tx, prizeId: string, amount: number): Promise<void> {
    if (amount <= 0) return;
    const ids = await tx
        .select({ id: raffleSlots.id })
        .from(raffleSlots)
        .where(and(eq(raffleSlots.prizeId, prizeId), isNull(raffleSlots.blockId)))
        .orderBy(desc(raffleSlots.id))
        .limit(amount);
    if (ids.length === 0) return;
    await tx.delete(raffleSlots).where(
        inArray(
            raffleSlots.id,
            ids.map((row) => row.id)
        )
    );
}

/** ¿El premio tiene algún lugar en un bloque sorteado o con ganadores (un bloque a medias)? */
export async function prizeHasDrawnSlots(tx: Tx, prizeId: string): Promise<boolean> {
    const [row] = await tx
        .select({ id: raffleSlots.id })
        .from(raffleSlots)
        .innerJoin(raffleBlocks, eq(raffleBlocks.id, raffleSlots.blockId))
        .where(
            and(
                eq(raffleSlots.prizeId, prizeId),
                or(
                    eq(raffleBlocks.status, 'sorteado'),
                    sql`exists (select 1 from raffle_winners w where w.block_id = ${raffleBlocks.id})`
                )
            )
        )
        .limit(1);
    return row !== undefined;
}

export async function deleteSlotRow(tx: Tx, slotId: string): Promise<void> {
    await tx.delete(raffleSlots).where(eq(raffleSlots.id, slotId));
}

/** Hasta `limit` lugares sin asignar del premio, en el orden de los ids. */
export async function listFreeSlotIds(tx: Tx, prizeId: string, limit: number): Promise<string[]> {
    const rows = await tx
        .select({ id: raffleSlots.id })
        .from(raffleSlots)
        .where(and(eq(raffleSlots.prizeId, prizeId), isNull(raffleSlots.blockId)))
        .orderBy(asc(raffleSlots.id))
        .limit(limit);
    return rows.map((row) => row.id);
}

export async function setSlotsBlock(tx: Tx, slotIds: string[], blockId: string | null): Promise<void> {
    if (slotIds.length === 0) return;
    await tx.update(raffleSlots).set({ blockId }).where(inArray(raffleSlots.id, slotIds));
}

/* ------------------------------- Bloques ------------------------------- */

export async function listBlocks(raffleId: string, executor: Executor = db): Promise<RaffleBlockRow[]> {
    return executor
        .select()
        .from(raffleBlocks)
        .where(eq(raffleBlocks.raffleId, raffleId))
        .orderBy(asc(raffleBlocks.position));
}

export async function findBlock(blockId: string, executor: Executor = db): Promise<RaffleBlockRow | null> {
    const [row] = await executor.select().from(raffleBlocks).where(eq(raffleBlocks.id, blockId)).limit(1);
    return row ?? null;
}

/** Crea un bloque pendiente en la posición dada (por defecto `completo`). */
export async function insertBlock(
    tx: Tx,
    raffleId: string,
    position: number,
    drawMode: DrawMode = 'completo'
): Promise<RaffleBlockRow> {
    const [row] = await tx.insert(raffleBlocks).values({ raffleId, position, drawMode }).returning();
    if (row === undefined) throw new Error('No se pudo crear el bloque');
    return row;
}

/** Borra bloques; sus lugares quedan sin asignar (`on delete set null`). */
export async function deleteBlocks(tx: Tx, blockIds: string[]): Promise<void> {
    if (blockIds.length === 0) return;
    await tx.delete(raffleBlocks).where(inArray(raffleBlocks.id, blockIds));
}

/** Deja los bloques en el orden dado (posiciones 1..n), pasando antes por negativos por la restricción única. */
export async function applyBlockOrder(tx: Tx, raffleId: string, orderedIds: string[]): Promise<void> {
    await tx
        .update(raffleBlocks)
        .set({ position: sql`-${raffleBlocks.position}` })
        .where(eq(raffleBlocks.raffleId, raffleId));
    for (const [index, id] of orderedIds.entries()) {
        await tx
            .update(raffleBlocks)
            .set({ position: index + 1 })
            .where(and(eq(raffleBlocks.id, id), eq(raffleBlocks.raffleId, raffleId)));
    }
}

/** El bloque con el candado de fila (se toma después del del sorteo). */
export async function lockBlock(tx: Tx, blockId: string): Promise<RaffleBlockRow | null> {
    const [row] = await tx.select().from(raffleBlocks).where(eq(raffleBlocks.id, blockId)).limit(1).for('update');
    return row ?? null;
}

/** Cambia el modo de sorteo del bloque. */
export async function setBlockDrawMode(tx: Tx, blockId: string, drawMode: DrawMode): Promise<void> {
    await tx.update(raffleBlocks).set({ drawMode }).where(eq(raffleBlocks.id, blockId));
}

/** Inserta lugares ya asignados a un bloque (en tandas, por el tope de parámetros de Postgres). */
export async function insertSlotsInBlock(
    tx: Tx,
    raffleId: string,
    prizeId: string,
    blockId: string,
    amount: number
): Promise<void> {
    const CHUNK = 5000;
    for (let done = 0; done < amount; done += CHUNK) {
        const size = Math.min(CHUNK, amount - done);
        await tx.insert(raffleSlots).values(Array.from({ length: size }, () => ({ raffleId, prizeId, blockId })));
    }
}

/** Los bloques del sorteo que ya tienen algún ganador (sorteados o a medias). */
export async function blockIdsWithWinners(raffleId: string, executor: Executor = db): Promise<Set<string>> {
    const rows = await executor
        .selectDistinct({ id: raffleWinners.blockId })
        .from(raffleWinners)
        .where(eq(raffleWinners.raffleId, raffleId));
    return new Set(rows.map((row) => row.id));
}

/** Los ganadores de un bloque con el lugar que ocupan. */
export async function listBlockWinners(
    tx: Tx,
    blockId: string
): Promise<{ slotId: string; eventParticipantId: string; drawOrder: number }[]> {
    return tx
        .select({
            slotId: raffleWinners.slotId,
            eventParticipantId: raffleWinners.eventParticipantId,
            drawOrder: raffleWinners.drawOrder
        })
        .from(raffleWinners)
        .where(eq(raffleWinners.blockId, blockId))
        .orderBy(asc(raffleWinners.drawOrder));
}

/** Marca el bloque como sorteado. */
export async function markBlockDrawn(tx: Tx, blockId: string, drawnAt: Date): Promise<void> {
    await tx.update(raffleBlocks).set({ status: 'sorteado', drawnAt }).where(eq(raffleBlocks.id, blockId));
}

/* ------------------------------- Sorteo ------------------------------- */

/** Candado por evento hasta el final de la transacción: dos sorteos del mismo evento sortean entre la misma gente. */
export async function lockEventDraws(tx: Tx, eventId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${eventId}::text, 0))`);
}

/** Los participantes que ya ganaron un premio en el evento (de cualquier sorteo). */
export async function listWinnerParticipantIds(eventId: string, executor: Executor = db): Promise<Set<string>> {
    const rows = await executor
        .select({ id: raffleWinners.eventParticipantId })
        .from(raffleWinners)
        .where(eq(raffleWinners.eventId, eventId));
    return new Set(rows.map((row) => row.id));
}

export async function insertWinners(
    tx: Tx,
    rows: Omit<RaffleWinnerRow, 'id'>[]
): Promise<void> {
    if (rows.length === 0) return;
    await tx.insert(raffleWinners).values(rows);
}

export type WinnerWithPrize = {
    blockId: string;
    slotId: string;
    drawnAt: Date;
    drawOrder: number;
    eventParticipantId: string;
    prize: RafflePrizeRow;
};

/** Los ganadores del sorteo con su premio, por bloque y orden de salida. */
export async function listWinners(raffleId: string, executor: Executor = db): Promise<WinnerWithPrize[]> {
    const rows = await executor
        .select({
            blockId: raffleWinners.blockId,
            slotId: raffleWinners.slotId,
            drawnAt: raffleWinners.drawnAt,
            drawOrder: raffleWinners.drawOrder,
            eventParticipantId: raffleWinners.eventParticipantId,
            prize: rafflePrizes
        })
        .from(raffleWinners)
        .innerJoin(rafflePrizes, eq(rafflePrizes.id, raffleWinners.prizeId))
        .where(eq(raffleWinners.raffleId, raffleId))
        .orderBy(asc(raffleWinners.blockId), asc(raffleWinners.drawOrder));
    return rows;
}

export async function raffleHasWinners(tx: Tx, raffleId: string): Promise<boolean> {
    const [row] = await tx
        .select({ id: raffleWinners.id })
        .from(raffleWinners)
        .where(eq(raffleWinners.raffleId, raffleId))
        .limit(1);
    return row !== undefined;
}

/** Borra los ganadores del bloque y lo deja pendiente (sin `drawn_at`). Los lugares siguen en el bloque. */
export async function clearBlockDraw(tx: Tx, blockId: string): Promise<void> {
    await tx.delete(raffleWinners).where(eq(raffleWinners.blockId, blockId));
    await tx.update(raffleBlocks).set({ status: 'pendiente', drawnAt: null }).where(eq(raffleBlocks.id, blockId));
}

export type EventWinnerRow = {
    eventParticipantId: string;
    drawOrder: number;
    drawnAt: Date;
    prizeId: string;
    prizeName: string;
    raffleId: string;
    raffleName: string;
    blockId: string;
    blockNumber: number;
};

/** Todos los ganadores del evento (de todas sus sorteos) por fecha de sorteo y orden de salida. */
export async function listEventWinners(eventId: string): Promise<EventWinnerRow[]> {
    return db
        .select({
            eventParticipantId: raffleWinners.eventParticipantId,
            drawOrder: raffleWinners.drawOrder,
            drawnAt: raffleWinners.drawnAt,
            prizeId: rafflePrizes.id,
            prizeName: rafflePrizes.name,
            raffleId: raffles.id,
            raffleName: raffles.name,
            blockId: raffleBlocks.id,
            blockNumber: sql<number>`(select count(*) from raffle_blocks b where b.raffle_id = ${raffleBlocks.raffleId} and b.position <= ${raffleBlocks.position})::int`
        })
        .from(raffleWinners)
        .innerJoin(rafflePrizes, eq(rafflePrizes.id, raffleWinners.prizeId))
        .innerJoin(raffles, eq(raffles.id, raffleWinners.raffleId))
        .innerJoin(raffleBlocks, eq(raffleBlocks.id, raffleWinners.blockId))
        .where(eq(raffleWinners.eventId, eventId))
        .orderBy(asc(raffleWinners.drawnAt), asc(raffleWinners.drawOrder));
}
