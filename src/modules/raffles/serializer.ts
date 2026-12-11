import type { RafflePrizeRow, RaffleRow } from './schema.js';
import type { Premio, Rifa } from './validators.js';

export function toRifa(raffle: RaffleRow, stats: { premios: number; lugares: number }): Rifa {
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

export function toPremio(prize: RafflePrizeRow): Premio {
    return {
        id: prize.id,
        nombre: prize.name,
        cantidad: prize.quantity,
        orden: prize.position,
        fotoUrl: prize.photoPath === null ? null : `/api/premios/${prize.id}/foto?v=${photoVersion(prize.photoPath)}`
    };
}
