import type { SlotCounts } from './repository.js';
import type { DrawMode, RaffleBlockRow, RafflePrizeRow, RaffleRow, RaffleSlotRow } from './schema.js';
import type { Bloque, Ganador, Lugar, ModoBloque, Premio, Sorteo } from './validators.js';

const MODE_TO_API: Record<DrawMode, ModoBloque> = {
    completo: 'completo',
    uno_a_uno: 'uno-a-uno',
    cinco_a_cinco: 'cinco-a-cinco'
};
export const MODE_TO_DB: Record<ModoBloque, DrawMode> = {
    completo: 'completo',
    'uno-a-uno': 'uno_a_uno',
    'cinco-a-cinco': 'cinco_a_cinco'
};

/** El modo del bloque como lo ve la API (`uno-a-uno`, con guiones). */
export const toModo = (block: RaffleBlockRow): ModoBloque => MODE_TO_API[block.drawMode];

export function toSorteo(raffle: RaffleRow, stats: { premios: number; lugares: number }): Sorteo {
    return {
        id: raffle.id,
        nombre: raffle.name,
        descripcion: raffle.description,
        fecha: raffle.raffleDate,
        estado: raffle.status,
        premios: stats.premios,
        lugares: stats.lugares
    };
}

/** La versión de la foto (el sufijo del nombre del archivo): cambia al reemplazarla y rompe la caché del navegador. */
export function photoVersion(photoPath: string): string {
    return /-([0-9a-f]{8})\.jpg$/.exec(photoPath)?.[1] ?? '0';
}

export function fotoUrlDe(prize: RafflePrizeRow): string | null {
    return prize.photoPath === null ? null : `/api/premios/${prize.id}/foto?v=${photoVersion(prize.photoPath)}`;
}

export function toPremio(prize: RafflePrizeRow, counts?: SlotCounts): Premio {
    return {
        id: prize.id,
        nombre: prize.name,
        cantidad: prize.quantity,
        orden: prize.position,
        fotoUrl: fotoUrlDe(prize),
        // Sin conteo (premio recién armado) todos los lugares están libres.
        enBloques: counts?.enBloques ?? 0,
        libres: counts?.libres ?? prize.quantity
    };
}

export const toLugar = (slot: RaffleSlotRow): Lugar => ({ id: slot.id, premioId: slot.prizeId });

/** Los bloques en orden, con sus lugares (ya vienen agrupados por el orden del inventario) y el `siguiente`. */
export function toBloques(
    blocks: RaffleBlockRow[],
    slots: RaffleSlotRow[],
    winners: Map<string, Ganador[]> = new Map()
): Bloque[] {
    const nextId = blocks.find((block) => block.status === 'pendiente')?.id;
    return blocks.map((block, index) => ({
        id: block.id,
        numero: index + 1,
        estado: block.status,
        sorteadoEn: block.drawnAt?.toISOString() ?? null,
        lugares: slots.filter((slot) => slot.blockId === block.id).map(toLugar),
        siguiente: block.id === nextId,
        ganadores: winners.get(block.id) ?? [],
        modo: toModo(block)
    }));
}

export const toGanador = (
    orden: number,
    person: { boleto: number; nombre: string },
    prize: RafflePrizeRow
): Ganador => ({
    orden,
    boleto: person.boleto,
    nombre: person.nombre,
    premio: { id: prize.id, nombre: prize.name, fotoUrl: fotoUrlDe(prize) }
});
