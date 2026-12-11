import { randomBytes } from 'node:crypto';
import { db } from '../../db/client.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { logger } from '../../shared/logger.js';
import { reencodeJpeg } from '../../shared/images/process.js';
import { removeFiles, writeFileAtomic } from '../../shared/images/storage.js';
import { countPresentNotExcluded, requireEvent } from '../core/index.js';
import {
    applyPrizeOrder,
    deletePrizeRow,
    deleteRaffleRow,
    findPrize,
    findRaffle,
    findRaffleWithStats,
    insertPrize,
    insertRaffle,
    listPrizes,
    listRaffles,
    lockRaffle,
    updatePrize,
    updateRaffle,
    type Tx
} from './repository.js';
import type { RafflePrizeRow, RaffleRow } from './schema.js';
import { toPremio, toRifa } from './serializer.js';
import {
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
    const [evento, prizes, elegibles] = await Promise.all([
        requireEvent(found.raffle.eventId),
        listPrizes(raffleId),
        countPresentNotExcluded(found.raffle.eventId)
    ]);
    return {
        rifa: toRifa(found.raffle, found),
        evento: { id: evento.id, nombre: evento.name, fecha: evento.eventDate, slug: evento.slug },
        premios: prizes.map(toPremio),
        resumen: { premios: found.premios, lugares: found.lugares, elegibles }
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

export async function crearPremio(raffleId: string, body: { nombre: string; cantidad: number }): Promise<Premio> {
    return withRaffle(raffleId, {}, async (tx) =>
        toPremio(await insertPrize(tx, { raffleId, name: body.nombre, quantity: body.cantidad }))
    );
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

export async function editarPremio(prizeId: string, body: { nombre?: string; cantidad?: number }): Promise<Premio> {
    return withPrize(prizeId, async (tx, prize) => {
        await updatePrize(tx, prizeId, {
            ...(body.nombre === undefined ? {} : { name: body.nombre }),
            ...(body.cantidad === undefined ? {} : { quantity: body.cantidad })
        });
        const updated = await findPrize(prizeId, tx);
        return toPremio(updated ?? prize);
    });
}

/** Borra el premio y su foto, y recompacta el orden de los demás (1..n). */
export async function eliminarPremio(prizeId: string): Promise<void> {
    const photoPath = await withPrize(prizeId, async (tx, prize) => {
        await deletePrizeRow(tx, prizeId);
        const rest = await listPrizes(prize.raffleId, tx);
        await applyPrizeOrder(
            tx,
            prize.raffleId,
            rest.map((row) => row.id)
        );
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
        return (await listPrizes(raffleId, tx)).map(toPremio);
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
        const { previous, updated } = await withPrize(prizeId, async (tx, prize) => {
            await updatePrize(tx, prizeId, { photoPath });
            return { previous: prize.photoPath, updated: { ...prize, photoPath } };
        });
        if (previous !== null) await removeQuietly([previous], { prizeId });
        return toPremio(updated);
    } catch (error) {
        await removeQuietly([photoPath], { prizeId });
        throw error;
    }
}

export async function quitarFotoPremio(prizeId: string): Promise<Premio> {
    const { previous, updated } = await withPrize(prizeId, async (tx, prize) => {
        if (prize.photoPath !== null) await updatePrize(tx, prizeId, { photoPath: null });
        return { previous: prize.photoPath, updated: { ...prize, photoPath: null } };
    });
    if (previous !== null) await removeQuietly([previous], { prizeId });
    return toPremio(updated);
}

/** La ruta de la foto del premio (lectura: sirve también con la rifa cerrada). 404 si no tiene. */
export async function rutaFotoPremio(prizeId: string): Promise<string> {
    const prize = await findPrize(prizeId);
    if (prize === null) throw prizeNotFound();
    if (prize.photoPath === null) throw prizeHasNoPhoto();
    return prize.photoPath;
}
