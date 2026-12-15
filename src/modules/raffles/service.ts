import { randomBytes } from 'node:crypto';
import { db } from '../../db/client.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { logger } from '../../shared/logger.js';
import { reencodeJpeg } from '../../shared/images/process.js';
import { removeFiles, writeFileAtomic } from '../../shared/images/storage.js';
import {
    getParticipantAuthorsWithTicket,
    getParticipantIdentities,
    listPresentNotExcluded,
    requireEvent
} from '../core/index.js';
import { pickDistinct, pickOne, shuffle } from './random.js';
import {
    applyBlockOrder,
    blockIdsWithWinners,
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
    listFreeSlotIds,
    clearBlockDraw,
    insertWinners,
    listEventWinners,
    listBlocks,
    listPrizes,
    listRaffles,
    listSlots,
    listBlockWinners,
    listWinnerParticipantIds,
    listWinners,
    lockBlock,
    lockEventDraws,
    lockRaffle,
    markBlockDrawn,
    raffleHasWinners,
    prizeHasDrawnSlots,
    setBlockDrawMode,
    insertSlotsInBlock,
    setSlotsBlock,
    slotCountsByPrize,
    updatePrize,
    updateRaffle,
    type Tx
} from './repository.js';
import type { RaffleBlockRow, RafflePrizeRow, RaffleRow, RaffleSlotRow } from './schema.js';
import { buildCsv } from '../../shared/csv.js';
import { MODE_TO_DB, fotoUrlDe, toBloques, toGanador, toLugar, toModo, toPremio, toSorteo } from './serializer.js';
import {
    BLOCK_ORDER_MESSAGE,
    BLOCK_STARTED_MESSAGE,
    BLOCK_STARTED_TITLE,
    NOT_DRAWN_MESSAGE,
    NOT_DRAWN_TITLE,
    DRAW_NOT_OPEN_MESSAGE,
    DRAW_NOT_OPEN_TITLE,
    PRIZE_ORDER_MESSAGE,
    PRIZE_PHOTO_SIDE,
    type AgregarLugaresBody,
    type DividirBody,
    type ErrorImportacion,
    type ImportarPremiosBody,
    type ModoBloque,
    IMPORT_MAX_SLOTS,
    IMPORT_QUANTITY_MAX,
    IMPORT_QUANTITY_MESSAGE,
    PRIZE_NAME_MESSAGE,
    type CrearSorteoBody,
    type DetalleSorteoData,
    type TombolaData,
    type AnularData,
    type GanadoresEventoData,
    type ResultadosData,
    type SortearData,
    type EditarSorteoBody,
    type EstadoSorteo,
    type Ganador,
    type Premio,
    type Sorteo
} from './validators.js';
import { validationError } from '../../shared/http/errors.js';
import { ApiError } from '../../shared/http/api-response.js';

export const raffleNotFound = () =>
    notFound({ title: 'Sorteo no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
export const prizeNotFound = () =>
    notFound({ title: 'Premio no encontrado', message: 'Puede que lo hayan eliminado. Actualizá la lista.' });
export const prizeHasNoPhoto = () =>
    notFound({ title: 'El premio no tiene foto', message: 'Subí una foto para este premio.' });
const raffleClosed = () =>
    conflict({ title: 'El sorteo está cerrado', message: 'Volvé a abrirlo para cambiar el inventario.' });

/* ------------------------------- Sorteos ------------------------------- */

async function sorteoDe(raffleId: string, executor?: Tx): Promise<Sorteo> {
    const row = await findRaffleWithStats(raffleId, executor);
    if (row === null) throw raffleNotFound();
    return toSorteo(row.raffle, row);
}

export async function listarSorteos(eventoId: string): Promise<Sorteo[]> {
    await requireEvent(eventoId);
    return (await listRaffles(eventoId)).map((row) => toSorteo(row.raffle, row));
}

export async function crearSorteo(eventoId: string, body: CrearSorteoBody): Promise<Sorteo> {
    const evento = await requireEvent(eventoId);
    const row = await insertRaffle({
        eventId: eventoId,
        name: body.nombre,
        description: body.descripcion ?? null,
        raffleDate: body.fecha ?? evento.eventDate
    });
    return toSorteo(row, { premios: 0, lugares: 0 });
}

export async function detalleSorteo(raffleId: string): Promise<DetalleSorteoData> {
    const found = await findRaffleWithStats(raffleId);
    if (found === null) throw raffleNotFound();
    const [evento, prizes, counts, slots, blocks, elegibles] = await Promise.all([
        requireEvent(found.raffle.eventId),
        listPrizes(raffleId),
        slotCountsByPrize(raffleId),
        listSlots(raffleId),
        listBlocks(raffleId),
        countElegibles(found.raffle.eventId)
    ]);
    const bloques = toBloques(blocks, slots, await ganadoresPorBloque(raffleId));
    const sinAsignar = slots.filter((slot) => slot.blockId === null);
    return {
        sorteo: toSorteo(found.raffle, found),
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
 * Corre `fn` dentro de una transacción con el sorteo bloqueado. `closedCheck` (por defecto sí): un sorteo cerrado es de
 * solo lectura (409). 404 si el sorteo no existe.
 */
async function withRaffle<T>(
    raffleId: string,
    options: { allowClosed?: boolean },
    fn: (tx: Tx, raffle: RaffleRow) => Promise<T>
): Promise<T> {
    return db.transaction(async (tx) => {
        const raffle = await lockRaffle(tx, raffleId);
        if (raffle === null) throw raffleNotFound();
        if (raffle.status === 'cerrado' && options.allowClosed !== true) throw raffleClosed();
        return fn(tx, raffle);
    });
}

export async function editarSorteo(raffleId: string, body: EditarSorteoBody): Promise<Sorteo> {
    return withRaffle(raffleId, {}, async (tx) => {
        await updateRaffle(tx, raffleId, {
            ...(body.nombre === undefined ? {} : { name: body.nombre }),
            ...(body.descripcion === undefined ? {} : { description: body.descripcion }),
            ...(body.fecha === undefined ? {} : { raffleDate: body.fecha })
        });
        return sorteoDe(raffleId, tx);
    });
}

/** Cualquier cambio de estado vale (también reabrir); repetir el estado no cambia nada. */
export async function cambiarEstado(raffleId: string, estado: EstadoSorteo): Promise<Sorteo> {
    return withRaffle(raffleId, { allowClosed: true }, async (tx, raffle) => {
        if (raffle.status !== estado) await updateRaffle(tx, raffleId, { status: estado });
        return sorteoDe(raffleId, tx);
    });
}

/** Borra el sorteo con sus premios y las fotos de sus premios en disco. 409 si el sorteo ya tiene ganadores. */
export async function eliminarSorteo(raffleId: string): Promise<void> {
    const paths = await withRaffle(raffleId, {}, async (tx) => {
        if (await raffleHasWinners(tx, raffleId)) {
            throw conflict({
                title: 'El sorteo ya tiene ganadores',
                message: 'No se puede eliminar un sorteo con ganadores.'
            });
        }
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

/** Corre `fn` con el premio y su sorteo bloqueado (404 si no existen; 409 si está cerrado). */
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

/** Quita el premio del sorteo (sus lugares caen en cascada) y recompacta el orden de los demás (1..n). */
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

/** Reordena con el set **exacto** de ids del sorteo (400 si falta, sobra o se repite alguno). */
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

/* ------------------------------- Importar premios (feature 5, fase 5) ------------------------------- */

const MAX_IMPORT_ERRORS = 100;
type CeldaCruda = string | number | null | undefined;

const celdaVacia = (value: CeldaCruda): boolean => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** La cantidad de una fila: entero de 1 a 500, como número o como texto de dígitos. `null` si no vale. */
function leerCantidad(value: CeldaCruda): number | null {
    const parsed = typeof value === 'string' ? (/^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN) : value;
    if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 1 || parsed > IMPORT_QUANTITY_MAX) return null;
    return parsed;
}

/** El nombre del premio: recortado, de 2 a 120 caracteres. `null` si no vale. */
function leerDescripcion(value: CeldaCruda): string | null {
    if (value === null || value === undefined) return null;
    const name = String(value).trim();
    return name.length >= 2 && name.length <= 120 ? name : null;
}

/** Misma descripción = mismo premio: sin mayúsculas, sin tildes y sin espacios repetidos. */
const prizeKey = (name: string): string =>
    name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

type ParsedSheet = { nombre: string; lineas: { name: string; key: string; cantidad: number }[] };

/** Valida todas las filas (no se corta en la primera): `errores` va por hoja y fila, hasta 100; `totalErrores` es el total. */
function leerHojas(body: ImportarPremiosBody): { hojas: ParsedSheet[]; errores: ErrorImportacion[]; totalErrores: number } {
    const errores: ErrorImportacion[] = [];
    let totalErrores = 0;
    const fail = (hoja: string, fila: number, campo: 'cantidad' | 'descripcion', mensaje: string): void => {
        totalErrores += 1;
        if (errores.length < MAX_IMPORT_ERRORS) errores.push({ hoja, fila, campo, mensaje });
    };
    const hojas = body.hojas.map((hoja): ParsedSheet => {
        const lineas: ParsedSheet['lineas'] = [];
        for (const row of [...hoja.filas].sort((a, b) => a.fila - b.fila)) {
            if (celdaVacia(row.cantidad) && celdaVacia(row.descripcion)) continue;
            const cantidad = leerCantidad(row.cantidad);
            const name = leerDescripcion(row.descripcion);
            if (cantidad === null) fail(hoja.nombre, row.fila, 'cantidad', IMPORT_QUANTITY_MESSAGE);
            if (name === null) fail(hoja.nombre, row.fila, 'descripcion', PRIZE_NAME_MESSAGE);
            if (cantidad !== null && name !== null) lineas.push({ name, key: prizeKey(name), cantidad });
        }
        return { nombre: hoja.nombre, lineas };
    });
    return { hojas, errores, totalErrores };
}

/**
 * Carga inicial de un sorteo sin premios desde las filas crudas de un Excel: una hoja por bloque (en orden, modo
 * `completo`) y un premio por descripción distinta (cantidad = suma de todas las hojas). Todo o nada.
 */
export async function importarPremios(
    raffleId: string,
    body: ImportarPremiosBody
): Promise<{ detalle: DetalleSorteoData; total: number; bloques: number; warnings: string[] }> {
    const summary = await withRaffle(raffleId, {}, async (tx) => {
        if ((await listPrizes(raffleId, tx)).length > 0) {
            throw conflict({
                title: 'El sorteo ya tiene premios',
                message: 'La importación es para cargar los premios de un sorteo vacío.'
            });
        }
        const { hojas, errores, totalErrores } = leerHojas(body);
        if (totalErrores > 0) {
            throw new ApiError({
                statusCode: 400,
                title: 'Revisá el archivo',
                message: 'El archivo tiene filas con errores. No se importó nada.',
                data: { errores, totalErrores }
            });
        }
        const withRows = hojas.filter((hoja) => hoja.lineas.length > 0);
        if (withRows.length === 0) {
            throw new ApiError({
                statusCode: 400,
                title: 'Revisá el archivo',
                message: 'El archivo no tiene premios.'
            });
        }
        const suma = withRows.reduce((sum, hoja) => hoja.lineas.reduce((n, line) => n + line.cantidad, sum), 0);
        if (suma > IMPORT_MAX_SLOTS) {
            throw new ApiError({
                statusCode: 400,
                title: 'Revisá el archivo',
                message: `El archivo suma ${suma} premios y el máximo es 10.000.`
            });
        }
        const warnings = hojas
            .filter((hoja) => hoja.lineas.length === 0)
            .map((hoja) => `La hoja "${hoja.nombre}" no tiene premios y se salteó.`);

        // El inventario: un premio por descripción, en el orden de la primera aparición.
        const inventory = new Map<string, { name: string; cantidad: number }>();
        for (const hoja of withRows) {
            for (const line of hoja.lineas) {
                const known = inventory.get(line.key);
                if (known === undefined) inventory.set(line.key, { name: line.name, cantidad: line.cantidad });
                else known.cantidad += line.cantidad;
            }
        }
        const prizeIds = new Map<string, string>();
        for (const [key, item] of inventory) {
            const prize = await insertPrize(tx, { raffleId, name: item.name, quantity: item.cantidad });
            prizeIds.set(key, prize.id);
        }
        // Un bloque por hoja; sus lugares nacen asignados (el orden dentro del bloque lo da la posición del premio).
        let total = 0;
        for (const [index, hoja] of withRows.entries()) {
            const block = await insertBlock(tx, raffleId, index + 1);
            const perPrize = new Map<string, number>();
            for (const line of hoja.lineas) perPrize.set(line.key, (perPrize.get(line.key) ?? 0) + line.cantidad);
            for (const [key, cantidad] of perPrize) {
                const prizeId = prizeIds.get(key);
                if (prizeId === undefined) throw new Error('Falta el premio importado');
                await insertSlotsInBlock(tx, raffleId, prizeId, block.id, cantidad);
                total += cantidad;
            }
        }
        return { total, bloques: withRows.length, warnings };
    });
    return { ...summary, detalle: await detalleSorteo(raffleId) };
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
    if (raffle.status === 'cerrado') throw raffleClosed();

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

/** La ruta de la foto del premio (lectura: sirve también con el sorteo cerrado). 404 si no tiene. */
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
const blockStarted = () => conflict({ title: BLOCK_STARTED_TITLE, message: BLOCK_STARTED_MESSAGE });

/** Un bloque está bloqueado si se sorteó o, siendo 1 a 1, ya tiene ganadores (a medias). */
const isLocked = (block: RaffleBlockRow, withWinners: Set<string>): boolean =>
    block.status === 'sorteado' || withWinners.has(block.id);

/** El `409` de un bloque bloqueado: "ya se sorteó" o, a medias, "ya empezó a sortearse". */
const lockedError = (block: RaffleBlockRow) => (block.status === 'sorteado' ? blockDrawn() : blockStarted());

/**
 * Reparte en cascada todos los lugares que no están en un bloque bloqueado (sorteado o con ganadores). Los bloques
 * pendientes sin ganadores se borran. Cada escalón, en orden, arma bloques de `tamano` lugares con su modo mientras
 * queden al menos `tamano`; con lo que sobra se arma un bloque más con el modo de `sobrantes`. Los bloques nuevos van
 * después de los bloqueados. Responde con el detalle del sorteo.
 */
export async function dividirBloques(raffleId: string, body: DividirBody): Promise<DetalleSorteoData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        const withWinners = await blockIdsWithWinners(raffleId, tx);
        await deleteBlocks(
            tx,
            blocks.filter((block) => !isLocked(block, withWinners)).map((block) => block.id)
        );
        const kept = blocks.filter((block) => isLocked(block, withWinners));
        const free = (await listSlots(raffleId, tx)).filter((slot) => slot.blockId === null);
        if (free.length === 0) {
            throw conflict({
                title: 'No hay premios para repartir',
                message: 'Agregá premios al inventario antes de armar los bloques.'
            });
        }
        let position = kept.reduce((max, block) => Math.max(max, block.position), 0);
        let cursor = 0;
        const fill = async (size: number, modo: ModoBloque): Promise<void> => {
            position += 1;
            const block = await insertBlock(tx, raffleId, position, MODE_TO_DB[modo]);
            await setSlotsBlock(
                tx,
                free.slice(cursor, cursor + size).map((slot) => slot.id),
                block.id
            );
            cursor += size;
        };
        for (const step of body.escalones) {
            while (free.length - cursor >= step.tamano) await fill(step.tamano, step.modo);
        }
        if (cursor < free.length) await fill(free.length - cursor, body.sobrantes);
    });
    return detalleSorteo(raffleId);
}

/** Un bloque vacío al final. */
export async function crearBloque(raffleId: string): Promise<DetalleSorteoData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        await insertBlock(tx, raffleId, blocks.reduce((max, block) => Math.max(max, block.position), 0) + 1);
    });
    return detalleSorteo(raffleId);
}

/** Borra un bloque pendiente: sus lugares vuelven a sin asignar y las posiciones se recompactan. */
export async function eliminarBloque(bloqueId: string): Promise<DetalleSorteoData> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    await withRaffle(first.raffleId, {}, async (tx) => {
        const block = await findBlock(bloqueId, tx);
        if (block === null) throw blockNotFound();
        if (isLocked(block, await blockIdsWithWinners(first.raffleId, tx))) throw lockedError(block);
        await deleteBlocks(tx, [bloqueId]);
        const rest = await listBlocks(first.raffleId, tx);
        await applyBlockOrder(
            tx,
            first.raffleId,
            rest.map((row) => row.id)
        );
    });
    return detalleSorteo(first.raffleId);
}

/** Reordena los bloques pendientes (set exacto); siempre quedan después de los bloqueados (sorteados o con ganadores), que no se mueven. */
export async function reordenarBloques(raffleId: string, bloqueIds: string[]): Promise<DetalleSorteoData> {
    await withRaffle(raffleId, {}, async (tx) => {
        const blocks = await listBlocks(raffleId, tx);
        const withWinners = await blockIdsWithWinners(raffleId, tx);
        const pending = new Set(blocks.filter((block) => !isLocked(block, withWinners)).map((block) => block.id));
        const exact =
            bloqueIds.length === pending.size &&
            new Set(bloqueIds).size === bloqueIds.length &&
            bloqueIds.every((id) => pending.has(id));
        if (!exact) {
            throw validationError([{ code: 'custom', path: ['bloqueIds'], message: BLOCK_ORDER_MESSAGE }]);
        }
        const drawn = blocks.filter((block) => isLocked(block, withWinners)).map((block) => block.id);
        await applyBlockOrder(tx, raffleId, [...drawn, ...bloqueIds]);
    });
    return detalleSorteo(raffleId);
}

/** Mueve un lugar a un bloque pendiente de su sorteo (o a sin asignar con `null`). */
export async function moverLugar(lugarId: string, bloqueId: string | null): Promise<DetalleSorteoData> {
    const first = await findSlot(lugarId);
    if (first === null) throw slotNotFound();
    await withRaffle(first.raffleId, {}, async (tx) => {
        const slot = await findSlot(lugarId, tx);
        if (slot === null) throw slotNotFound();
        const withWinners = await blockIdsWithWinners(first.raffleId, tx);
        const origin = slot.blockId === null ? null : await findBlock(slot.blockId, tx);
        if (origin !== null && isLocked(origin, withWinners)) throw lockedError(origin);
        if (bloqueId !== null) {
            const target = await findBlock(bloqueId, tx);
            if (target === null || target.raffleId !== slot.raffleId) throw blockNotFound();
            if (isLocked(target, withWinners)) throw lockedError(target);
        }
        if (slot.blockId !== bloqueId) await setSlotsBlock(tx, [lugarId], bloqueId);
    });
    return detalleSorteo(first.raffleId);
}

/**
 * Agrega a un bloque varias unidades de varios premios, tomando lugares sin asignar. Todo o nada: valida primero los
 * premios (404) y las cantidades (409) y recién después mueve. Sin tope de lugares por bloque. Mismas reglas que
 * `moverLugar` (sorteo cerrado, bloque sorteado o con ganadores). Dentro del bloque los lugares siguen el orden del
 * inventario, como siempre.
 */
export async function agregarLugares(bloqueId: string, body: AgregarLugaresBody): Promise<{ detalle: DetalleSorteoData; total: number }> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    const total = await withRaffle(first.raffleId, {}, async (tx) => {
        const block = await lockBlock(tx, bloqueId);
        if (block === null) throw blockNotFound();
        if (isLocked(block, await blockIdsWithWinners(first.raffleId, tx))) throw lockedError(block);

        const prizes = new Map<string, RafflePrizeRow>();
        for (const item of body.premios) {
            const prize = await findPrize(item.premioId, tx);
            if (prize === null || prize.raffleId !== first.raffleId) throw prizeNotFound();
            prizes.set(item.premioId, prize);
        }
        const toMove: string[] = [];
        for (const item of body.premios) {
            const ids = await listFreeSlotIds(tx, item.premioId, item.cantidad);
            if (ids.length < item.cantidad) {
                throw conflict({
                    title: 'No alcanzan los premios',
                    message: `De "${prizes.get(item.premioId)?.name ?? ''}" quedan ${ids.length} sin asignar.`
                });
            }
            toMove.push(...ids);
        }
        await setSlotsBlock(tx, toMove, bloqueId);
        return toMove.length;
    });
    return { detalle: await detalleSorteo(first.raffleId), total };
}

/**
 * Borra un lugar sin asignar: baja en 1 la cantidad del premio y, si era el último, borra el premio (con su foto)
 * y recompacta el orden del inventario.
 */
export async function eliminarLugar(lugarId: string): Promise<DetalleSorteoData> {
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
    return detalleSorteo(first.raffleId);
}

/**
 * Cambia el modo de sorteo de un bloque. 409 si el sorteo está cerrado o el bloque ya tiene ganadores. Toma el candado
 * del bloque (después del del sorteo, como el sorteo) para no cruzarse con una tirada.
 */
export async function cambiarModo(bloqueId: string, modo: ModoBloque): Promise<DetalleSorteoData> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    await withRaffle(first.raffleId, {}, async (tx) => {
        const block = await lockBlock(tx, bloqueId);
        if (block === null) throw blockNotFound();
        if (block.status === 'sorteado' || (await blockIdsWithWinners(first.raffleId, tx)).has(bloqueId)) {
            throw blockStarted();
        }
        if (block.drawMode !== MODE_TO_DB[modo]) await setBlockDrawMode(tx, bloqueId, MODE_TO_DB[modo]);
    });
    return detalleSorteo(first.raffleId);
}

/* ------------------------------- Sorteo ------------------------------- */

const raffleNotOpen = () => conflict({ title: DRAW_NOT_OPEN_TITLE, message: DRAW_NOT_OPEN_MESSAGE });

/** Los elegibles del evento: presentes, no excluidos y sin premio en el evento. El único cálculo de elegibles. */
async function listElegibles(eventId: string, executor?: Tx) {
    const [present, winners] = await Promise.all([
        listPresentNotExcluded(eventId, executor),
        listWinnerParticipantIds(eventId, executor)
    ]);
    return present.filter((person) => !winners.has(person.eventParticipantId));
}

async function countElegibles(eventId: string): Promise<number> {
    return (await listElegibles(eventId)).length;
}

/** Los ganadores del sorteo por bloque, en el orden de salida. */
async function ganadoresPorBloque(raffleId: string): Promise<Map<string, Ganador[]>> {
    const winners = await listWinners(raffleId);
    const people = await getParticipantAuthorsWithTicket(winners.map((winner) => winner.eventParticipantId));
    const byBlock = new Map<string, Ganador[]>();
    for (const winner of winners) {
        const person = people.get(winner.eventParticipantId);
        if (person === undefined) continue;
        byBlock.set(winner.blockId, [
            ...(byBlock.get(winner.blockId) ?? []),
            toGanador(winner.drawOrder, person, winner.prize)
        ]);
    }
    return byBlock;
}

/**
 * Sortea un bloque completo en una sola transacción: elige N elegibles al azar (N = lugares del bloque), reparte al
 * azar los premios del bloque entre ellos y deja el bloque sorteado. Bloqueos: el evento, el sorteo y el bloque.
 */
export async function sortearBloque(bloqueId: string): Promise<SortearData> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    const raffleRef = await findRaffle(first.raffleId);
    if (raffleRef === null) throw blockNotFound();

    return db.transaction(async (tx) => {
        await lockEventDraws(tx, raffleRef.eventId);
        const raffle = await lockRaffle(tx, raffleRef.id);
        if (raffle === null) throw blockNotFound();
        const block = await lockBlock(tx, bloqueId);
        if (block === null) throw blockNotFound();
        if (raffle.status !== 'abierto') throw raffleNotOpen();
        if (block.status === 'sorteado') throw blockDrawn();

        const slots = (await listSlots(raffle.id, tx)).filter((slot) => slot.blockId === bloqueId);
        if (slots.length === 0) {
            throw conflict({ title: 'El bloque está vacío', message: 'Agregá lugares al bloque antes de sortearlo.' });
        }
        if (block.drawMode === 'uno_a_uno') return sortearUnoAUno(tx, raffle, block, slots);
        if (block.drawMode === 'cinco_a_cinco') return sortearCincoACinco(tx, raffle, block, slots);
        const eligible = await listElegibles(raffle.eventId, tx);
        if (eligible.length < slots.length) {
            throw conflict({
                title: 'Faltan participantes',
                message: `Hay ${slots.length} premios y solo ${eligible.length} participantes elegibles.`,
                data: { premios: slots.length, elegibles: eligible.length }
            });
        }

        const chosen = pickDistinct(eligible, slots.length);
        const mixed = shuffle(slots);
        const drawnAt = new Date();
        const assignments = chosen.map((person, index) => {
            const slot = mixed[index];
            if (slot === undefined) throw new Error('Faltan lugares para repartir');
            return { person, slot, orden: index + 1 };
        });
        await insertWinners(
            tx,
            assignments.map(({ person, slot, orden }) => ({
                raffleId: raffle.id,
                blockId: bloqueId,
                slotId: slot.id,
                prizeId: slot.prizeId,
                eventId: raffle.eventId,
                eventParticipantId: person.eventParticipantId,
                drawOrder: orden,
                drawnAt
            }))
        );
        await markBlockDrawn(tx, bloqueId, drawnAt);

        const prizes = new Map((await listPrizes(raffle.id, tx)).map((prize) => [prize.id, prize]));
        const blocks = await listBlocks(raffle.id, tx);
        const ganadores = assignments.map(({ person, slot, orden }) => {
            const prize = prizes.get(slot.prizeId);
            if (prize === undefined) throw new Error('El premio del lugar sorteado no existe');
            return toGanador(orden, person, prize);
        });
        return {
            bloque: {
                id: bloqueId,
                numero: blocks.findIndex((row) => row.id === bloqueId) + 1,
                sorteadoEn: drawnAt.toISOString()
            },
            ganadores,
            elegibles: eligible.length - chosen.length
        };
    });
}

/**
 * Una tirada de un bloque 1 a 1: un ganador para el siguiente lugar sin ganador (en el orden del inventario). Corre
 * dentro de la transacción de `sortearBloque` (con el evento, el sorteo y el bloque bloqueados).
 */
async function sortearUnoAUno(
    tx: Tx,
    raffle: RaffleRow,
    block: RaffleBlockRow,
    slots: RaffleSlotRow[]
): Promise<SortearData> {
    const won = new Set((await listBlockWinners(tx, block.id)).map((winner) => winner.slotId));
    const remaining = slots.filter((slot) => !won.has(slot.id));
    const slot = remaining[0];
    if (slot === undefined) throw blockDrawn();
    const eligible = await listElegibles(raffle.eventId, tx);
    if (eligible.length === 0) {
        throw conflict({ title: 'No hay elegibles', message: 'No quedan participantes elegibles.' });
    }
    const person = pickOne(eligible);
    const orden = won.size + 1;
    const drawnAt = new Date();
    await insertWinners(tx, [
        {
            raffleId: raffle.id,
            blockId: block.id,
            slotId: slot.id,
            prizeId: slot.prizeId,
            eventId: raffle.eventId,
            eventParticipantId: person.eventParticipantId,
            drawOrder: orden,
            drawnAt
        }
    ]);
    const terminado = remaining.length === 1;
    if (terminado) await markBlockDrawn(tx, block.id, drawnAt);

    const prize = await findPrize(slot.prizeId, tx);
    if (prize === null) throw new Error('El premio del lugar sorteado no existe');
    const blocks = await listBlocks(raffle.id, tx);
    return {
        bloque: {
            id: block.id,
            numero: blocks.findIndex((row) => row.id === block.id) + 1,
            sorteadoEn: drawnAt.toISOString()
        },
        ganadores: [toGanador(orden, person, prize)],
        elegibles: eligible.length - 1,
        terminado,
        restantes: remaining.length - 1
    };
}

/** Los lugares que saca cada tirada de un bloque 5 a 5. */
const TANDA_CINCO = 5;

/**
 * Una tirada de un bloque 5 a 5: toma los siguientes (hasta 5) lugares sin ganador del bloque, en el orden del
 * inventario, elige ese mismo número de elegibles distintos y reparte los lugares al azar entre ellos. Corre dentro de
 * la transacción de `sortearBloque` (con el evento, el sorteo y el bloque bloqueados).
 */
async function sortearCincoACinco(
    tx: Tx,
    raffle: RaffleRow,
    block: RaffleBlockRow,
    slots: RaffleSlotRow[]
): Promise<SortearData> {
    const won = new Set((await listBlockWinners(tx, block.id)).map((winner) => winner.slotId));
    const remaining = slots.filter((slot) => !won.has(slot.id));
    if (remaining.length === 0) throw blockDrawn();
    const batch = remaining.slice(0, TANDA_CINCO);
    const eligible = await listElegibles(raffle.eventId, tx);
    if (eligible.length < batch.length) {
        throw conflict({
            title: 'Faltan participantes',
            message: `Hay ${batch.length} premios y solo ${eligible.length} participantes elegibles.`,
            data: { premios: batch.length, elegibles: eligible.length }
        });
    }
    const chosen = pickDistinct(eligible, batch.length);
    const mixed = shuffle(batch);
    const drawnAt = new Date();
    const assignments = chosen.map((person, index) => {
        const slot = mixed[index];
        if (slot === undefined) throw new Error('Faltan lugares para repartir');
        return { person, slot, orden: won.size + index + 1 };
    });
    await insertWinners(
        tx,
        assignments.map(({ person, slot, orden }) => ({
            raffleId: raffle.id,
            blockId: block.id,
            slotId: slot.id,
            prizeId: slot.prizeId,
            eventId: raffle.eventId,
            eventParticipantId: person.eventParticipantId,
            drawOrder: orden,
            drawnAt
        }))
    );
    const terminado = remaining.length === batch.length;
    if (terminado) await markBlockDrawn(tx, block.id, drawnAt);

    const prizes = new Map((await listPrizes(raffle.id, tx)).map((prize) => [prize.id, prize]));
    const blocks = await listBlocks(raffle.id, tx);
    const ganadores = assignments.map(({ person, slot, orden }) => {
        const prize = prizes.get(slot.prizeId);
        if (prize === undefined) throw new Error('El premio del lugar sorteado no existe');
        return toGanador(orden, person, prize);
    });
    return {
        bloque: {
            id: block.id,
            numero: blocks.findIndex((row) => row.id === block.id) + 1,
            sorteadoEn: drawnAt.toISOString()
        },
        ganadores,
        elegibles: eligible.length - chosen.length,
        terminado,
        restantes: remaining.length - batch.length
    };
}

/** Lo que necesita la tómbola de un sorteo (funciona en cualquier estado). */
export async function datosDeTombola(raffleId: string): Promise<TombolaData> {
    const raffle = await findRaffle(raffleId);
    if (raffle === null) throw raffleNotFound();
    const [evento, prizes, slots, blocks, byBlock, elegibles, winnersRaw] = await Promise.all([
        requireEvent(raffle.eventId),
        listPrizes(raffleId),
        listSlots(raffleId),
        listBlocks(raffleId),
        ganadoresPorBloque(raffleId),
        countElegibles(raffle.eventId),
        listWinners(raffleId)
    ]);
    const prizeById = new Map(prizes.map((prize) => [prize.id, prize]));
    const nextId = blocks.find((block) => block.status === 'pendiente')?.id;
    const wonSlots = new Set(winnersRaw.map((winner) => winner.slotId));
    const bloques = blocks.map((block, index) => {
        const grouped = new Map<string, number>();
        const blockSlots = slots.filter((slot) => slot.blockId === block.id);
        for (const slot of blockSlots) grouped.set(slot.prizeId, (grouped.get(slot.prizeId) ?? 0) + 1);
        const nextSlot =
            block.drawMode === 'uno_a_uno' && block.status === 'pendiente'
                ? blockSlots.find((slot) => !wonSlots.has(slot.id))
                : undefined;
        const wonInBlock = blockSlots.filter((slot) => wonSlots.has(slot.id)).length;
        const lugaresSinGanador = blockSlots.length - wonInBlock;
        const siguienteTirada =
            block.drawMode === 'cinco_a_cinco' && block.status === 'pendiente' && lugaresSinGanador > 0
                ? {
                      numero: Math.floor(wonInBlock / TANDA_CINCO) + 1,
                      total: Math.ceil(blockSlots.length / TANDA_CINCO),
                      cantidad: Math.min(TANDA_CINCO, lugaresSinGanador)
                  }
                : null;
        const nextPrize = nextSlot === undefined ? undefined : prizeById.get(nextSlot.prizeId);
        return {
            id: block.id,
            numero: index + 1,
            estado: block.status,
            sorteadoEn: block.drawnAt?.toISOString() ?? null,
            siguiente: block.id === nextId,
            premios: [...grouped].flatMap(([premioId, cantidad]) => {
                const prize = prizeById.get(premioId);
                return prize === undefined ? [] : [{ premioId, nombre: prize.name, fotoUrl: fotoUrlDe(prize), cantidad }];
            }),
            ganadores: byBlock.get(block.id) ?? [],
            modo: toModo(block),
            siguienteTirada,
            siguientePremio:
                nextSlot === undefined || nextPrize === undefined
                    ? null
                    : {
                          lugarId: nextSlot.id,
                          premio: { id: nextPrize.id, nombre: nextPrize.name, fotoUrl: fotoUrlDe(nextPrize) },
                          numero: (byBlock.get(block.id)?.length ?? 0) + 1,
                          total: blockSlots.length
                      }
        };
    });
    return {
        sorteo: { id: raffle.id, nombre: raffle.name, fecha: raffle.raffleDate, estado: raffle.status },
        evento: { id: evento.id, nombre: evento.name },
        elegibles,
        boletoMaximo: evento.lastTicketNumber,
        premiosPorSortear: bloques
            .filter((block) => block.estado === 'pendiente')
            .reduce(
                (sum, block) =>
                    sum + block.premios.reduce((n, premio) => n + premio.cantidad, 0) - block.ganadores.length,
                0
            ),
        ganadoresTotal: [...byBlock.values()].reduce((sum, list) => sum + list.length, 0),
        bloques
    };
}

/**
 * Repite el sorteo de un bloque (también uno a medias): borra sus ganadores (sin registro) y lo deja pendiente. Mismos bloqueos y en el mismo
 * orden que el sorteo (evento, sorteo, bloque), así un `anular` y un `sortear` del mismo bloque se serializan.
 */
export async function anularSorteo(bloqueId: string): Promise<AnularData> {
    const first = await findBlock(bloqueId);
    if (first === null) throw blockNotFound();
    const raffleRef = await findRaffle(first.raffleId);
    if (raffleRef === null) throw blockNotFound();

    return db.transaction(async (tx) => {
        await lockEventDraws(tx, raffleRef.eventId);
        const raffle = await lockRaffle(tx, raffleRef.id);
        if (raffle === null) throw blockNotFound();
        const block = await lockBlock(tx, bloqueId);
        if (block === null) throw blockNotFound();
        if (raffle.status !== 'abierto') throw raffleNotOpen();
        if (block.status !== 'sorteado' && !(await blockIdsWithWinners(raffle.id, tx)).has(bloqueId)) {
            throw conflict({ title: NOT_DRAWN_TITLE, message: NOT_DRAWN_MESSAGE });
        }

        await clearBlockDraw(tx, bloqueId);
        const blocks = await listBlocks(raffle.id, tx);
        return {
            bloque: { id: bloqueId, numero: blocks.findIndex((row) => row.id === bloqueId) + 1 },
            elegibles: (await listElegibles(raffle.eventId, tx)).length
        };
    });
}

/* ------------------------------- Resultados ------------------------------- */

/** Los resultados del sorteo: los bloques sorteados (y los a medias) con sus ganadores (con identidad) y lo que queda sin sortear. */
export async function resultadosDeSorteo(raffleId: string): Promise<ResultadosData> {
    return (await cargarResultados(raffleId)).data;
}

async function cargarResultados(
    raffleId: string
): Promise<{ data: ResultadosData; drawnAt: Map<string, string> }> {
    const raffle = await findRaffle(raffleId);
    if (raffle === null) throw raffleNotFound();
    const [evento, prizes, slots, blocks, winners] = await Promise.all([
        requireEvent(raffle.eventId),
        listPrizes(raffleId),
        listSlots(raffleId),
        listBlocks(raffleId),
        listWinners(raffleId)
    ]);
    const people = await getParticipantIdentities(winners.map((winner) => winner.eventParticipantId));
    const withWinners = new Set(winners.map((winner) => winner.blockId));
    // La fecha de la tirada de cada ganador (para el CSV), por bloque y orden de salida.
    const drawnAt = new Map<string, string>();

    const bloques = blocks.flatMap((block, index) => {
        const drawn = block.status === 'sorteado' && block.drawnAt !== null;
        if (!drawn && !withWinners.has(block.id)) return [];
        const ganadores = winners
            .filter((winner) => winner.blockId === block.id)
            .flatMap((winner) => {
                const person = people.get(winner.eventParticipantId);
                if (person === undefined) return [];
                drawnAt.set(`${block.id}:${winner.drawOrder}`, winner.drawnAt.toISOString());
                return [{ ...toGanador(winner.drawOrder, person, winner.prize), identidad: person.identidad }];
            });
        return [
            {
                id: block.id,
                numero: index + 1,
                sorteadoEn: drawn ? (block.drawnAt?.toISOString() ?? null) : null,
                completo: drawn,
                total: slots.filter((slot) => slot.blockId === block.id).length,
                ganadores
            }
        ];
    });

    const won = new Set(winners.map((winner) => winner.slotId));
    const pending = new Map<string, number>();
    for (const slot of slots) {
        if (!won.has(slot.id)) pending.set(slot.prizeId, (pending.get(slot.prizeId) ?? 0) + 1);
    }
    const sinSortear = prizes.flatMap((prize) => {
        const cantidad = pending.get(prize.id);
        return cantidad === undefined ? [] : [{ premioId: prize.id, nombre: prize.name, cantidad }];
    });
    const sinSortearTotal = sinSortear.reduce((sum, item) => sum + item.cantidad, 0);
    return {
        drawnAt,
        data: {
            sorteo: { id: raffle.id, nombre: raffle.name, fecha: raffle.raffleDate, estado: raffle.status },
            evento: { id: evento.id, nombre: evento.name },
            totales: {
                premios: slots.length,
                sorteados: slots.length - sinSortearTotal,
                sinSortear: sinSortearTotal,
                ganadores: bloques.reduce((sum, block) => sum + block.ganadores.length, 0)
            },
            bloques,
            sinSortear
        }
    };
}

const CSV_HEADER = ['bloque', 'orden', 'boleto', 'nombre', 'identidad', 'premio', 'sorteado'];

/** Un nombre de archivo seguro: minúsculas, sin acentos ni símbolos. */
export function safeFilename(name: string): string {
    const base = name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return base === '' ? 'sorteo' : base;
}

/** El CSV de resultados (con BOM) y el nombre del archivo. */
export async function resultadosCsv(raffleId: string): Promise<{ filename: string; csv: string }> {
    const { data, drawnAt } = await cargarResultados(raffleId);
    const rows = data.bloques.flatMap((block) =>
        block.ganadores.map((winner) => [
            String(block.numero),
            String(winner.orden),
            String(winner.boleto),
            winner.nombre,
            winner.identidad,
            winner.premio.nombre,
            drawnAt.get(`${block.id}:${winner.orden}`) ?? block.sorteadoEn ?? ''
        ])
    );
    return { filename: `${safeFilename(data.sorteo.nombre)}-resultados.csv`, csv: buildCsv(CSV_HEADER, rows) };
}

/** Los ganadores de todos los sorteos del evento (los usa Participantes para el filtro y la marca "Ganó"). */
export async function ganadoresDeEvento(eventoId: string): Promise<GanadoresEventoData> {
    await requireEvent(eventoId);
    const rows = await listEventWinners(eventoId);
    const people = await getParticipantAuthorsWithTicket(rows.map((row) => row.eventParticipantId));
    const ganadores = rows.flatMap((row) => {
        const person = people.get(row.eventParticipantId);
        if (person === undefined) return [];
        return [
            {
                eventParticipantId: row.eventParticipantId,
                boleto: person.boleto,
                nombre: person.nombre,
                premio: { id: row.prizeId, nombre: row.prizeName },
                sorteo: { id: row.raffleId, nombre: row.raffleName },
                bloque: { id: row.blockId, numero: row.blockNumber },
                sorteadoEn: row.drawnAt.toISOString()
            }
        ];
    });
    return { ganadores, total: ganadores.length };
}
