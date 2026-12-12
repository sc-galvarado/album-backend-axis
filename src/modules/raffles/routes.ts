import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, RequestHandler, Response } from 'express';
import { Router } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { validationError } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { validate } from '../../shared/http/validate.js';
import { UnsupportedImageError } from '../../shared/images/process.js';
import { absolutePath } from '../../shared/images/storage.js';
import { requireAdmin } from '../core/index.js';
import {
    cambiarEstado,
    crearBloque,
    crearPremio,
    anularSorteo,
    crearRifa,
    datosDeSorteo,
    detalleRifa,
    dividirBloques,
    editarPremio,
    editarRifa,
    eliminarBloque,
    eliminarLugar,
    eliminarPremio,
    eliminarRifa,
    ganadoresDeEvento,
    guardarFotoPremio,
    listarRifas,
    moverLugar,
    prizeHasNoPhoto,
    quitarFotoPremio,
    reordenarBloques,
    reordenarPremios,
    resultadosCsv,
    resultadosDeRifa,
    rutaFotoPremio,
    sortearBloque
} from './service.js';
import {
    MAX_PRIZE_PHOTO_BYTES,
    PRIZE_PHOTO_MESSAGE,
    bloqueParamsSchema,
    crearPremioBodySchema,
    crearRifaBodySchema,
    dividirBodySchema,
    editarPremioBodySchema,
    editarRifaBodySchema,
    estadoRifaBodySchema,
    eventoGanadoresParamsSchema,
    eventoRifasParamsSchema,
    lugarParamsSchema,
    moverLugarBodySchema,
    ordenBloquesBodySchema,
    ordenPremiosBodySchema,
    premioParamsSchema,
    rifaParamsSchema,
    type DetalleRifaData,
    type PremioData,
    type PremiosData,
    type RifaData,
    type AnularData,
    type GanadoresEventoData,
    type ResultadosData,
    type RifasData,
    type SortearData,
    type SorteoData
} from './validators.js';

/** Traduce los errores de multer a `ApiError`. */
function multerError(error: unknown): unknown {
    if (!(error instanceof MulterError)) return error;
    if (error.code === 'LIMIT_FILE_SIZE') {
        return new ApiError({ statusCode: 413, title: 'Foto muy pesada', message: 'La foto supera los 15 MB.' });
    }
    return validationError([{ code: 'custom', path: ['foto'], message: PRIZE_PHOTO_MESSAGE }]);
}

const uploader = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PRIZE_PHOTO_BYTES, files: 1, fields: 2, fieldSize: 1024, parts: 4 }
}).single('foto');

const readMultipart: RequestHandler = (req, res, next) => {
    uploader(req, res, (error: unknown) => {
        next(error === undefined || error === null ? undefined : multerError(error));
    });
};

/** Pone el archivo dentro del body para validarlo (un `400` con `path: "foto"` si falta). */
const attachFile: RequestHandler = (req, _res, next) => {
    req.body = { foto: req.file?.buffer ?? null };
    next();
};
const fotoBodySchema = z.object({ foto: z.instanceof(Buffer, { message: PRIZE_PHOTO_MESSAGE }) });

const ok = <T>(res: Response, statusCode: number, title: string, message: string, data: T): void => {
    send(res, new ApiResponse<T>({ statusCode, title, message, data }));
};

/** Envía la foto del premio: 404 JSON si no tiene o falta el archivo. */
async function sendPrizeImage(premioId: string, res: Response, next: NextFunction): Promise<void> {
    try {
        const relative = await rutaFotoPremio(premioId);
        const file = absolutePath(relative);
        const info = await stat(file).catch(() => null);
        if (info === null || !info.isFile()) throw prizeHasNoPhoto();
        res.status(200).set({
            'Content-Type': 'image/jpeg',
            'Content-Length': String(info.size),
            'Cache-Control': 'private, max-age=300',
            'X-Content-Type-Options': 'nosniff'
        });
        await pipeline(createReadStream(file), res);
    } catch (error) {
        if (res.headersSent) {
            res.destroy();
            return;
        }
        next(error);
    }
}

/**
 * Rutas del módulo Rifas, todas del Admin (contrato: docs/api/contratos.md#feature-4-fase-1-rifas-e-inventario).
 */
export function createRafflesRouter(): Router {
    const router = Router();
    // Solo sobre las rutas del módulo: un `use` sin ruta tomaría todo `/api` (el 404 y los routers siguientes).
    router.use(['/eventos/:eventoId/rifas', '/eventos/:eventoId/ganadores', '/rifas', '/premios', '/bloques', '/lugares'], requireAdmin);

    router.get('/eventos/:eventoId/rifas', validate({ params: eventoRifasParamsSchema }), async (req, res) => {
        const rifas = await listarRifas(req.params.eventoId);
        ok<RifasData>(res, 200, 'Rifas del evento', 'Rifas de la más nueva a la más vieja.', { rifas });
    });

    router.post(
        '/eventos/:eventoId/rifas',
        validate({ params: eventoRifasParamsSchema, body: crearRifaBodySchema }),
        async (req, res) => {
            const rifa = await crearRifa(req.params.eventoId, req.body);
            ok<RifaData>(res, 201, 'Rifa creada', 'La rifa quedó en borrador.', { rifa });
        }
    );

    router.get('/rifas/:rifaId', validate({ params: rifaParamsSchema }), async (req, res) => {
        ok<DetalleRifaData>(res, 200, 'Rifa', 'Detalle de la rifa.', await detalleRifa(req.params.rifaId));
    });

    router.patch(
        '/rifas/:rifaId',
        validate({ params: rifaParamsSchema, body: editarRifaBodySchema }),
        async (req, res) => {
            const rifa = await editarRifa(req.params.rifaId, req.body);
            ok<RifaData>(res, 200, 'Rifa guardada', 'Guardamos los datos de la rifa.', { rifa });
        }
    );

    router.put(
        '/rifas/:rifaId/estado',
        validate({ params: rifaParamsSchema, body: estadoRifaBodySchema }),
        async (req, res) => {
            const rifa = await cambiarEstado(req.params.rifaId, req.body.estado);
            ok<RifaData>(res, 200, 'Estado actualizado', `La rifa quedó ${rifa.estado}.`, { rifa });
        }
    );

    router.delete('/rifas/:rifaId', validate({ params: rifaParamsSchema }), async (req, res) => {
        await eliminarRifa(req.params.rifaId);
        ok(res, 200, 'Rifa eliminada', 'La rifa y su inventario se eliminaron.', null);
    });

    router.post(
        '/rifas/:rifaId/premios',
        validate({ params: rifaParamsSchema, body: crearPremioBodySchema }),
        async (req, res) => {
            const premio = await crearPremio(req.params.rifaId, req.body);
            ok<PremioData>(res, 201, 'Premio agregado', 'El premio quedó al final del orden.', { premio });
        }
    );

    router.put(
        '/rifas/:rifaId/premios/orden',
        validate({ params: rifaParamsSchema, body: ordenPremiosBodySchema }),
        async (req, res) => {
            const premios = await reordenarPremios(req.params.rifaId, req.body.premioIds);
            ok<PremiosData>(res, 200, 'Orden guardado', 'Guardamos el orden de los premios.', { premios });
        }
    );

    router.patch(
        '/premios/:premioId',
        validate({ params: premioParamsSchema, body: editarPremioBodySchema }),
        async (req, res) => {
            const premio = await editarPremio(req.params.premioId, req.body);
            ok<PremioData>(res, 200, 'Premio guardado', 'Guardamos los datos del premio.', { premio });
        }
    );

    router.delete('/premios/:premioId', validate({ params: premioParamsSchema }), async (req, res) => {
        await eliminarPremio(req.params.premioId);
        ok(res, 200, 'Premio eliminado', 'El premio ya no está en el inventario.', null);
    });

    router.put(
        '/premios/:premioId/foto',
        validate({ params: premioParamsSchema }),
        readMultipart,
        attachFile,
        validate({ body: fotoBodySchema }),
        async (req, res) => {
            const premio = await guardarFotoPremio(req.params.premioId, req.body.foto).catch((error: unknown) => {
                if (error instanceof UnsupportedImageError) {
                    throw new ApiError({
                        statusCode: 415,
                        title: 'Formato no soportado',
                        message: 'Solo se pueden subir fotos JPEG, PNG o WebP.'
                    });
                }
                throw error;
            });
            ok<PremioData>(res, 200, 'Foto guardada', 'La foto del premio quedó actualizada.', { premio });
        }
    );

    router.delete('/premios/:premioId/foto', validate({ params: premioParamsSchema }), async (req, res) => {
        const premio = await quitarFotoPremio(req.params.premioId);
        ok<PremioData>(res, 200, 'Foto eliminada', 'El premio ya no tiene foto.', { premio });
    });

    router.get(
        '/premios/:premioId/foto',
        validate({ params: premioParamsSchema }),
        (req, res, next) => void sendPrizeImage(req.params.premioId, res, next)
    );

    /* ------------------------------- Bloques y lugares (fase 2): todos responden el detalle ------------------------------- */

    router.post(
        '/rifas/:rifaId/bloques/dividir',
        validate({ params: rifaParamsSchema, body: dividirBodySchema }),
        async (req, res) => {
            const data = await dividirBloques(req.params.rifaId, req.body.tamano);
            ok<DetalleRifaData>(res, 200, 'Bloques armados', 'Repartimos los lugares en bloques.', data);
        }
    );

    router.post('/rifas/:rifaId/bloques', validate({ params: rifaParamsSchema }), async (req, res) => {
        ok<DetalleRifaData>(res, 200, 'Bloque agregado', 'El bloque quedó al final.', await crearBloque(req.params.rifaId));
    });

    router.put(
        '/rifas/:rifaId/bloques/orden',
        validate({ params: rifaParamsSchema, body: ordenBloquesBodySchema }),
        async (req, res) => {
            const data = await reordenarBloques(req.params.rifaId, req.body.bloqueIds);
            ok<DetalleRifaData>(res, 200, 'Orden guardado', 'Guardamos el orden de los bloques.', data);
        }
    );

    router.delete('/bloques/:bloqueId', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await eliminarBloque(req.params.bloqueId);
        ok<DetalleRifaData>(res, 200, 'Bloque eliminado', 'Sus lugares quedaron sin asignar.', data);
    });

    router.put(
        '/lugares/:lugarId/bloque',
        validate({ params: lugarParamsSchema, body: moverLugarBodySchema }),
        async (req, res) => {
            const data = await moverLugar(req.params.lugarId, req.body.bloqueId);
            ok<DetalleRifaData>(res, 200, 'Lugar movido', 'Guardamos el cambio.', data);
        }
    );

    router.delete('/lugares/:lugarId', validate({ params: lugarParamsSchema }), async (req, res) => {
        const data = await eliminarLugar(req.params.lugarId);
        ok<DetalleRifaData>(res, 200, 'Lugar eliminado', 'Bajamos la cantidad del premio.', data);
    });

    /* ------------------------------- Sorteo (fase 3) ------------------------------- */

    router.post('/bloques/:bloqueId/sortear', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await sortearBloque(req.params.bloqueId);
        ok<SortearData>(res, 200, 'Bloque sorteado', `Sorteamos el bloque ${data.bloque.numero}.`, data);
    });

    router.get('/rifas/:rifaId/sorteo', validate({ params: rifaParamsSchema }), async (req, res) => {
        ok<SorteoData>(res, 200, 'Sorteo', 'Datos de la pantalla de sorteo.', await datosDeSorteo(req.params.rifaId));
    });

    /* ------------------------------- Resultados y repetir sorteo (fase 4) ------------------------------- */

    router.post('/bloques/:bloqueId/anular', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await anularSorteo(req.params.bloqueId);
        ok<AnularData>(res, 200, 'Sorteo anulado', `Anulamos el sorteo del bloque ${data.bloque.numero}.`, data);
    });

    router.get('/rifas/:rifaId/resultados', validate({ params: rifaParamsSchema }), async (req, res) => {
        ok<ResultadosData>(res, 200, 'Resultados', 'Resultados de la rifa.', await resultadosDeRifa(req.params.rifaId));
    });

    router.get('/rifas/:rifaId/resultados.csv', validate({ params: rifaParamsSchema }), async (req, res) => {
        const { filename, csv } = await resultadosCsv(req.params.rifaId);
        res.status(200)
            .set({
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${filename}"`,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff'
            })
            .send(csv);
    });

    router.get('/eventos/:eventoId/ganadores', validate({ params: eventoGanadoresParamsSchema }), async (req, res) => {
        const data = await ganadoresDeEvento(req.params.eventoId);
        ok<GanadoresEventoData>(res, 200, 'Ganadores del evento', 'Ganadores de todas las rifas del evento.', data);
    });

    return router;
}
