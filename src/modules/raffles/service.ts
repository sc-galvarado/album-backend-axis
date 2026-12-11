import { randomBytes } from 'node:crypto';
import { db } from '../../db/client.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { logger } from '../../shared/logger.js';
import { reencodeJpeg } from '../../shared/images/process.js';
import { removeFiles, writeFileAtomic } from '../../shared/images/storage.js';
import { countPresentNotExcluded, requireEvent } from '../core/index.js';
import {
    applyBlockOrder,
    applyPrizeOrder,
    countFreeSlots,
    deleteBlocks,
    deleteFreeSlots,
    deletePrizeRow,
    deleteRaffleRow,
    deleteSlotRow,
    findBlock,
    findPrize,
    findRaffle,
    findRaffleWithStats,
    findSlot,
    insertBlock,
    insertPrize,
    insertRaffle,
    insertSlots,
    listBlocks,
    listPrizes,
    listRaffles,
    listSlots,
    lockRaffle,
    prizeHasDrawnSlots,
    setSlotsBlock,
    slotCountsByPrize,
    updatePrize,
    updateRaffle,
    type Tx
} from './repository.js';
import type { RafflePrizeRow, RaffleRow } from './schema.js';
import { toBloques, toLugar, toPremio, toRifa } from './serializer.js';
import {
    BLOCK_ORDER_MESSAGE,
    PRIZE_ORDER_MESSAGE,
    PRIZE_PHOTO_SIDE,
    type CrearRifaBody,
    type DetalleRifaData,
    type EditarRifaBody,
    type EstadoRifa,
    type Premio,
    type Rifa
} from './validators.js';
import { validationError } from '../../shared/http/errors.js';

export const raffleNotFound = () =>
    notFound({ title: 'Rifa no encontrada', message: 'Puede que la hayan eliminado. Actualizá la lista.' });
export const prizeNotFound = () =>
    notFound({ title: 'Premio no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
export const prizeHasNoPhoto = () =>
    notFound({ title: 'El premio no tiene foto', message: 'Subí una foto para este premio.' });
const raffleClosed = () =>
    conflict({ title: 'La rifa está cerrada', message: 'Volvé a abrirla para cambiar el inventario.' });

/* ------------------------------- Rifas ------------------------------- */

async function rifaDe(raffleId: string, executor?: Tx): Promise<Rifa> {
    const row = await findRaffleWithStats(raffleId, executor);
    if (row === null) throw raffleNotFound();
    return toRifa(row.raffle, row);
}

export async function listarRifas(eventoId: string): Promise<Rifa[]> {
    await requireEvent(eventoId);
    return (await listRaffles(eventoId)).map((row) => toRifa(row.raffle, row));
}

export async function crearRifa(eventoId: string, body: CrearRifaBody): Promise<Rifa> {
    const evento = await requireEvent(eventoId);
    const row = await insertRaffle({
        eventId: eventoId,
        name: body.nombre,
        description: body.descripcion ?? null,
        raffleDate: body.fecha ?? evento.eventDate
    });
    return toRifa(row, { premios: 0, lugares: 0 });
}

export async function detalleRifa(raffleId: string): Promise<DetalleRifaData> {
    const found = await findRaffleWithStats(raffleId);
    if (found === null) throw raffleNotFound();
    const [evento, prizes, counts, slots, blocks, elegibles] = await Promise.all([
        requireEvent(found.raffle.eventId),
        listPrizes(raffleId),
        slotCountsByPrize(raffleId),
        listSlots(raffleId),
        listBlocks(raffleId),
        countPresentNotExcluded(found.raffle.eventId)
    ]);
    const bloques = toBloques(blocks, slots);
    const sinAsignar = slots.filter((slot) => slot.blockId === null);
    return {
        rifa: toRifa(found.raffle, found),
        evento: { id: evento.id, nombre: evento.name, fecha: evento.eventDate, slug: evento.slug },
        premios: prizes.map((prize) => toPremio(prize, counts.get(prize.id))),
        bloques,
        sinAsignar: sinAsignar.map(toLugar),
        resumen: {
            premios: found.premios,
            lugares: found.lugares,
            elegibles,
            bloques: bloques.length,
            sorteados: bloques.filter((block) => block.estado === 'sorteado').length,
            sinAsignar: sinAsignar.length
        }
    };
}

/**
 * Corre `fn` dentro de una transacción con la rifa bloqueada. `closedCheck` (por defecto sí): una rifa cerrada es de
 * solo lectura (409). 404 si la rifa no existe.
 */
async function withRaffle<T>(
    raffleId: string,
    options: { allowClosed?: boolean },
    fn: (tx: Tx, raffle: RaffleRow) => Promise<T>
): Promise<T> {
    return db.transaction(async (tx) => {
        const raffle = await lockRaffle(tx, raffleId);
        if (raffle === null) throw raffleNotFound();
        if (raffle.status === 'cerrada' && options.allowClosed !== true) throw raffleClosed();
        return fn(tx, raffle);
    });
}

export async function editarRifa(raffleId: string, body: EditarRifaBody): Promise<Rifa> {
    return withRaffle(raffleId, {}, async (tx) => {
        await updateRaffle(tx, raffleId, {
            ...(body.nombre === undefined ? {} : { name: body.nombre }),
            ...(body.descripcion === undefined ? {} : { description: body.descripcion }),
            ...(body.fecha === undefined ? {} : { raffleDate: body.fecha })
        });
        return rifaDe(raffleId, tx);
    });
}

/** Cualquier cambio de estado vale (también reabrir); repetir el estado no cambia nada. */
export async function cambiarEstado(raffleId: string, estado: EstadoRifa): Promise<Rifa> {
    return withRaffle(raffleId, { allowClosed: true }, async (tx, raffle) => {
        if (raffle.status !== estado) await updateRaffle(tx, raffleId, { status: estado });
        return rifaDe(raffleId, tx);
    });
}

/**
 * Borra la rifa con sus premios y las fotos de sus premios en disco.
 * Fase 3: acá se va a bloquear si la rifa tiene ganadores (409), dentro de la misma transacción.
 */
export async function eliminarRifa(raffleId: string): Promise<void> {
    const paths = await withRaffle(raffleId, {}, async (tx) => {
        const prizes = await listPrizes(raffleId, tx);
        await deleteRaffleRow(tx, raffleId);
        return prizes.flatMap((prize) => (prize.photoPath === null ? [] : [prize.photoPath]));
    });
    await removeQuietly(paths, { raffleId });
}

async function removeQuietly(paths: string[], context: Record<string, string>): Promise<void> {
    if (paths.length === 0) return;
    await removeFiles(paths).catch((error: unknown) =>
        logger.warn({ err: error, ...context }, 'No se pudieron borrar los archivos del premio')
    );
}

/* ------------------------------- Premios ------------------------------- */

/** El premio con sus lugares contados (libres y en bloques). */
async function premioDe(prizeId: string, executor?: Tx): Promise<Premio> {
    const prize = await findPrize(prizeId, executor);
    if (prize === null) throw prizeNotFound();
    return toPremio(prize, (await slotCountsByPrize(prize.raffleId, executor)).get(prizeId));
}

export async function crearPremio(raffleId: string, body: { nombre: string; cantidad: number }): Promise<Premio> {
    return withRaffle(raffleId, {}, async (tx) => {
        const prize = await insertPrize(tx, { raffleId, name: body.nombre, quantity: body.cantidad });
        await insertSlots(tx, raffleId, prize.id, body.cantidad);
        return premioDe(prize.id, tx);
    });
}

/** Corre `fn` con el premio y su rifa bloqueada (404 si no existen; 409 si está cerrada). */
async function withPrize<T>(
    prizeId: string,
    fn: (tx: Tx, prize: RafflePrizeRow, raffle: RaffleRow) => Promise<T>
): Promise<T> {
    const prize = await findPrize(prizeId);
    if (prize === null) throw prizeNotFound();
    return withRaffle(prize.raffleId, {}, async (tx, raffle) => {
        const current = await findPrize(prizeId, tx);
        if (current === null) throw prizeNotFound();
        return fn(tx, current, raffle);
    });
}

/** La cantidad es la de lugares: subir agrega lugares libres; bajar saca libres (409 si no alcanzan). */
async function syncQuantity(tx: Tx, prize: RafflePrizeRow, quantity: number): Promise<void> {
    if (quantity > prize.quantity) {
        await insertSlots(tx, prize.raffleId, prize.id, quantity - prize.quantity);
    } else if (quantity < prize.quantity) {
        const toRemove = prize.quantity - quantity;
        const free = await countFreeSlots(tx, prize.id);
        if (free < toRemove) {
            throw conflict({
                title: 'Hay lugares en bloques',
                message: `Quitá ${toRemove - free} lugar(es) de "${prize.name}" de los bloques antes de bajar la cantidad.`
            });
        }
        await deleteFreeSlots(tx, prize.id, toRemove);
    }
}

export async function editarPremio(prizeId: string, body: { nombre?: string; cantidad?: number }): Promise<Premio> {
    return withPrize(prizeId, async (tx, prize) => {
        if (body.cantidad !== undefined) await syncQuantity(tx, prize, body.cantidad);
        await updatePrize(tx, prizeId, {
            ...(body.nombre === undefined ? {} : { name: body.nombre }),
            ...(body.cantidad === undefined ? {} : { quantity: body.cantidad })
        });
        return premioDe(prizeId, tx);
    });
}

/** Quita el premio de la rifa (sus lugares caen en cascada) y recompacta el orden de los demás (1..n). */
async function removePrize(tx: Tx, prize: RafflePrizeRow): Promise<void> {
    await deletePrizeRow(tx, prize.id);
    const rest = await listPrizes(prize.raffleId, tx);
    await applyPrizeOrder(
        tx,
        prize.raffleId,
        rest.map((row) => row.id)
    );
}

/** Borra el premio, sus lugares (también los de bloques pendientes) y su foto. 409 si ya se sorteó algún lugar. */
export async function eliminarPremio(prizeId: string): Promise<void> {
    const photoPath = await withPrize(prizeId, async (tx, prize) => {
        if (await prizeHasDrawnSlots(tx, prizeId)) {
            throw conflict({ title: 'El premio ya se sorteó', message: 'Tiene lugares en un bloque sorteado.' });
        }
        await removePrize(tx, prize);
        return prize.photoPath;
    });
    if (photoPath !== null) await removeQuietly([photoPath], { prizeId });
}

/** Reordena con el set **exacto** de ids de la rifa (400 si falta, sobra o se repite alguno). */
export async function reordenarPremios(raffleId: string, premioIds: string[]): Promise<Premio[]> {
    return withRaffle(raffleId, {}, async (tx) => {
        const current = await listPrizes(raffleId, tx);
        const known = new Set(current.map((prize) => prize.id));
        const exact =
            premioIds.length === current.length &&
            new Set(premioIds).size === premioIds.length &&
            premioIds.every((id) => known.has(id));
        if (!exact) {
            throw validationError([{ code: 'custom', path: ['premioIds'], message: PRIZE_ORDER_MESSAGE }]);
        }
        await applyPrizeOrder(tx, raffleId, premioIds);
        const counts = await slotCountsByPrize(raffleId, tx);
        return (await listPrizes(raffleId, tx)).map((prize) => toPremio(prize, counts.get(prize.id)));
    });
}

/* ------------------------------- Foto del premio ------------------------------- */

/** Ruta relativa de la foto de un premio: lleva una versión al azar para romper la caché al reemplazarla. */
function prizePhotoPath(raffleId: string, prizeId: string): string {
    return `raffles/${raffleId}/${prizeId}-${randomBytes(4).toString('hex')}.jpg`;
}

/** Re-codifica a JPEG sin metadatos (800 px) y reemplaza la foto anterior. `UnsupportedImageError` si no es imagen. */
export async function guardarFotoPremio(prizeId: string, file: Buffer): Promise<Premio> {
    // Antes de procesar: 404 y 409 sin gastar CPU.
    const first = await findPrize(prizeId);
    if (first === null) throw prizeNotFound();
    const raffle = await findRaffle(first.raffleId);
    if (raffle === null) throw raffleNotFound();
    if (raffle.status === 'cerrada') throw raffleClosed();

    const { data } = await reencodeJpeg(file, { maxSide: PRIZE_PHOTO_SIDE, quality: 85 });
    const photoPath = prizePhotoPath(first.raffleId, prizeId);
    await writeFileAtomic(photoPath, data);
    try {
        const previous = await withPrize(prizeId, async (tx, prize) => {
            await updatePrize(tx, prizeId, { photoPath });
            return prize.photoPath;
        });
        if (previous !== null) await removeQuietly([previous], { prizeId });
        return await premioDe(prizeId);
    } catch (error) {
        await removeQuietly([photoPath], { prizeId });
        throw error;
    }
}

export async function quitarFotoPremio(prizeId: string): Promise<Premio> {
    const previous = await withPrize(prizeId, async (tx, prize) => {
        if (prize.photoPath !== null) await updatePrize(tx, prizeId, { photoPath: null });
        return prize.photoPath;
    });
    if (previous !== null) await removeQuietly([previous], { prizeId });
    return premioDe(prizeId);
}

/** La ruta de la foto del premio (lectura: sirve también con la rifa cerrada). 404 si no tiene. */
export async function rutaFotoPremio(prizeId: string): Promise<string> {
    const prize = await findPrize(prizeId);
    if (prize === null) throw prizeNotFound();
    if (prize.photoPath === null) throw prizeHasNoPhoto();
    return prize.photoPath;
}

/* ------------------------------- Bloques y lugares ------------------------------- */

const blockNotFound = () =>
    notFound({ title: 'Bloque no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
const slotNotFound = () =>
    notFound({ title: 'Lugar no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
const blockDrawn = () =>
    conflict({ title: 'El bloque ya se sorteó', message: 'Los lugares de un bloque sorteado no se pueden cambiar.' });

/**
 * Reparte todos los lugares que no están en un bloque sorteado en bloques pendientes nuevos de `tamano` lugares
 * (los pendientes anteriores se borran), después de los sorteados. Responde con el detalle de la rifa.
 */
export async function dividirBloques(raffleId: string, tamano: number): Promise<DetalleRifaData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        await deleteBlocks(
            tx,
            blocks.filter((block) => block.status === 'pendiente').map((block) => block.id)
        );
        const kept = blocks.filter((block) => block.status === 'sorteado');
        const free = (await listSlots(raffleId, tx)).filter((slot) => slot.blockId === null);
        if (free.length === 0) {
            throw conflict({
                title: 'No hay premios para repartir',
                message: 'Agregá premios al inventario antes de armar los bloques.'
            });
        }
        let position = kept.reduce((max, block) => Math.max(max, block.position), 0);
        for (let start = 0; start < free.length; start += tamano) {
            position += 1;
            const block = await insertBlock(tx, raffleId, position);
            await setSlotsBlock(
                tx,
                free.slice(start, start + tamano).map((slot) => slot.id),
                block.id
            );
        }
    });
    return detalleRifa(raffleId);
}

/** Un bloque vacío al final. */
export async function crearBloque(raffleId: string): Promise<DetalleRifaData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        await insertBlock(tx, raffleId, blocks.reduce((max, block) => Math.max(max, block.position), 0) + 1);
    });
    return detalleRifa(raffleId);
}

/** Borra un bloque pendiente: sus lugares vuelven a sin asignar y las posiciones se recompactan. */
export async function eliminarBloque(bloqueId: string): Promise<DetalleRifaData> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    await withRaffle(first.raffleId, {}, async (tx) => {
        const block = await findBlock(bloqueId, tx);
        if (block === null) throw blockNotFound();
        if (block.status === 'sorteado') throw blockDrawn();
        await deleteBlocks(tx, [bloqueId]);
        const rest = await listBlocks(first.raffleId, tx);
        await applyBlockOrder(
            tx,
            first.raffleId,
            rest.map((row) => row.id)
        );
    });
    return detalleRifa(first.raffleId);
}

/** Reordena los bloques pendientes (set exacto); siempre quedan después de los sorteados, que no se mueven. */
export async function reordenarBloques(raffleId: string, bloqueIds: string[]): Promise<DetalleRifaData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        const pending = new Set(blocks.filter((block) => block.status === 'pendiente').map((block) => block.id));
        const exact =
            bloqueIds.length === pending.size &&
            new Set(bloqueIds).size === bloqueIds.length &&
            bloqueIds.every((id) => pending.has(id));
        if (!exact) {
            throw validationError([{ code: 'custom', path: ['bloqueIds'], message: BLOCK_ORDER_MESSAGE }]);
        }
        const drawn = blocks.filter((block) => block.status === 'sorteado').map((block) => block.id);
        await applyBlockOrder(tx, raffleId, [...drawn, ...bloqueIds]);
    });
    return detalleRifa(raffleId);
}

/** Mueve un lugar a un bloque pendiente de su rifa (o a sin asignar con `null`). */
export async function moverLugar(lugarId: string, bloqueId: string | null): Promise<DetalleRifaData> {
    const first = await findSlot(lugarId);
    if (first === null) throw slotNotFound();
    await withRaffle(first.raffleId, {}, async (tx) => {
        const slot = await findSlot(lugarId, tx);
        if (slot === null) throw slotNotFound();
        const origin = slot.blockId === null ? null : await findBlock(slot.blockId, tx);
        if (origin?.status === 'sorteado') throw blockDrawn();
        if (bloqueId !== null) {
            const target = await findBlock(bloqueId, tx);
            if (target === null || target.raffleId !== slot.raffleId) throw blockNotFound();
            if (target.status === 'sorteado') throw blockDrawn();
        }
        if (slot.blockId !== bloqueId) await setSlotsBlock(tx, [lugarId], bloqueId);
    });
    return detalleRifa(first.raffleId);
}

/**
 * Borra un lugar sin asignar: baja en 1 la cantidad del premio y, si era el último, borra el premio (con su foto)
 * y recompacta el orden del inventario.
 */
export async function eliminarLugar(lugarId: string): Promise<DetalleRifaData> {
    const first = await findSlot(lugarId);
    if (first === null) throw slotNotFound();
    const photoPath = await withRaffle(first.raffleId, {}, async (tx) => {
        const slot = await findSlot(lugarId, tx);
        if (slot === null) throw slotNotFound();
        if (slot.blockId !== null) {
            throw conflict({
                title: 'Sacalo del bloque primero',
                message: 'Solo se puede eliminar un lugar que no está en un bloque.'
            });
        }
        const prize = await findPrize(slot.prizeId, tx);
        if (prize === null) throw prizeNotFound();
        await deleteSlotRow(tx, lugarId);
        if (prize.quantity <= 1) {
            await removePrize(tx, prize);
            return prize.photoPath;
        }
        await updatePrize(tx, prize.id, { quantity: prize.quantity - 1 });
        return null;
    });
    if (photoPath !== null) await removeQuietly([photoPath], { lugarId });
    return detalleRifa(first.raffleId);
}
