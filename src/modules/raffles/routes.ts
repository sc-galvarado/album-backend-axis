import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { NextFunction, RequestHandler, Response } from 'express';
import express, { Router } from 'express';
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
    agregarLugares,
    cambiarEstado,
    cambiarModo,
    crearBloque,
    crearPremio,
    anularSorteo,
    crearSorteo,
    datosDeTombola,
    detalleSorteo,
    dividirBloques,
    editarPremio,
    editarSorteo,
    eliminarBloque,
    eliminarLugar,
    eliminarPremio,
    eliminarSorteo,
    ganadoresDeEvento,
    guardarFotoPremio,
    importarPremios,
    listarSorteos,
    moverLugar,
    prizeHasNoPhoto,
    quitarFotoPremio,
    reordenarBloques,
    reordenarPremios,
    resultadosCsv,
    resultadosDeSorteo,
    rutaFotoPremio,
    sortearBloque
} from './service.js';
import {
    MAX_PRIZE_PHOTO_BYTES,
    PRIZE_PHOTO_MESSAGE,
    bloqueParamsSchema,
    crearPremioBodySchema,
    crearSorteoBodySchema,
    dividirBodySchema,
    editarPremioBodySchema,
    editarSorteoBodySchema,
    estadoSorteoBodySchema,
    eventoGanadoresParamsSchema,
    eventoSorteosParamsSchema,
    lugarParamsSchema,
    moverLugarBodySchema,
    ordenBloquesBodySchema,
    ordenPremiosBodySchema,
    premioParamsSchema,
    sorteoParamsSchema,
    modoBodySchema,
    importarPremiosBodySchema,
    agregarLugaresBodySchema,
    type DetalleSorteoData,
    type PremioData,
    type PremiosData,
    type SorteoData,
    type AnularData,
    type GanadoresEventoData,
    type ResultadosData,
    type SorteosData,
    type SortearData,
    type TombolaData
} from './validators.js';

/** La importación de premios trae su propio parser (5 MB): el global (1 MB) la saltea (ver `src/app.ts`). */
export const PRIZE_IMPORT_BODY_LIMIT = '5mb';
const PRIZE_IMPORT_PATH_PATTERN = /^\/api\/sorteos\/[^/]+\/premios\/importar\/?$/;
export function isPrizeImportRequest(method: string, path: string): boolean {
    return method === 'POST' && PRIZE_IMPORT_PATH_PATTERN.test(path);
}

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
 * Rutas del módulo Sorteos, todas del Admin (contrato: docs/api/contratos.md#feature-4-fase-1-sorteos-e-inventario).
 */
export function createRafflesRouter(): Router {
    const router = Router();
    // Solo sobre las rutas del módulo: un `use` sin ruta tomaría todo `/api` (el 404 y los routers siguientes).
    router.use(['/eventos/:eventoId/sorteos', '/eventos/:eventoId/ganadores', '/sorteos', '/premios', '/bloques', '/lugares'], requireAdmin);

    router.get('/eventos/:eventoId/sorteos', validate({ params: eventoSorteosParamsSchema }), async (req, res) => {
        const sorteos = await listarSorteos(req.params.eventoId);
        ok<SorteosData>(res, 200, 'Sorteos del evento', 'Sorteos del más nuevo al más viejo.', { sorteos });
    });

    router.post(
        '/eventos/:eventoId/sorteos',
        validate({ params: eventoSorteosParamsSchema, body: crearSorteoBodySchema }),
        async (req, res) => {
            const sorteo = await crearSorteo(req.params.eventoId, req.body);
            ok<SorteoData>(res, 201, 'Sorteo creado', 'El sorteo quedó en borrador.', { sorteo });
        }
    );

    router.get('/sorteos/:sorteoId', validate({ params: sorteoParamsSchema }), async (req, res) => {
        ok<DetalleSorteoData>(res, 200, 'Sorteo', 'Detalle del sorteo.', await detalleSorteo(req.params.sorteoId));
    });

    router.patch(
        '/sorteos/:sorteoId',
        validate({ params: sorteoParamsSchema, body: editarSorteoBodySchema }),
        async (req, res) => {
            const sorteo = await editarSorteo(req.params.sorteoId, req.body);
            ok<SorteoData>(res, 200, 'Sorteo guardado', 'Guardamos los datos del sorteo.', { sorteo });
        }
    );

    router.put(
        '/sorteos/:sorteoId/estado',
        validate({ params: sorteoParamsSchema, body: estadoSorteoBodySchema }),
        async (req, res) => {
            const sorteo = await cambiarEstado(req.params.sorteoId, req.body.estado);
            ok<SorteoData>(res, 200, 'Estado actualizado', `El sorteo quedó ${sorteo.estado}.`, { sorteo });
        }
    );

    router.delete('/sorteos/:sorteoId', validate({ params: sorteoParamsSchema }), async (req, res) => {
        await eliminarSorteo(req.params.sorteoId);
        ok(res, 200, 'Sorteo eliminado', 'El sorteo y su inventario se eliminaron.', null);
    });

    router.post(
        '/sorteos/:sorteoId/premios',
        validate({ params: sorteoParamsSchema, body: crearPremioBodySchema }),
        async (req, res) => {
            const premio = await crearPremio(req.params.sorteoId, req.body);
            ok<PremioData>(res, 201, 'Premio agregado', 'El premio quedó al final del orden.', { premio });
        }
    );

    router.post(
        '/sorteos/:sorteoId/premios/importar',
        express.json({ limit: PRIZE_IMPORT_BODY_LIMIT }),
        validate({ params: sorteoParamsSchema, body: importarPremiosBodySchema }),
        async (req, res) => {
            const { detalle, total, bloques, warnings } = await importarPremios(req.params.sorteoId, req.body);
            send(
                res,
                new ApiResponse<DetalleSorteoData>({
                    statusCode: 201,
                    title: 'Premios importados',
                    message: `Importamos ${total} premios en ${bloques} bloques.`,
                    data: detalle,
                    ...(warnings.length > 0 ? { warnings } : {})
                })
            );
        }
    );

    router.put(
        '/sorteos/:sorteoId/premios/orden',
        validate({ params: sorteoParamsSchema, body: ordenPremiosBodySchema }),
        async (req, res) => {
            const premios = await reordenarPremios(req.params.sorteoId, req.body.premioIds);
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
        '/sorteos/:sorteoId/bloques/dividir',
        validate({ params: sorteoParamsSchema, body: dividirBodySchema }),
        async (req, res) => {
            const data = await dividirBloques(req.params.sorteoId, req.body);
            ok<DetalleSorteoData>(res, 200, 'Bloques armados', 'Repartimos los lugares en bloques.', data);
        }
    );

    router.post('/sorteos/:sorteoId/bloques', validate({ params: sorteoParamsSchema }), async (req, res) => {
        ok<DetalleSorteoData>(res, 200, 'Bloque agregado', 'El bloque quedó al final.', await crearBloque(req.params.sorteoId));
    });

    router.put(
        '/sorteos/:sorteoId/bloques/orden',
        validate({ params: sorteoParamsSchema, body: ordenBloquesBodySchema }),
        async (req, res) => {
            const data = await reordenarBloques(req.params.sorteoId, req.body.bloqueIds);
            ok<DetalleSorteoData>(res, 200, 'Orden guardado', 'Guardamos el orden de los bloques.', data);
        }
    );

    router.delete('/bloques/:bloqueId', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await eliminarBloque(req.params.bloqueId);
        ok<DetalleSorteoData>(res, 200, 'Bloque eliminado', 'Sus lugares quedaron sin asignar.', data);
    });

    router.put(
        '/lugares/:lugarId/bloque',
        validate({ params: lugarParamsSchema, body: moverLugarBodySchema }),
        async (req, res) => {
            const data = await moverLugar(req.params.lugarId, req.body.bloqueId);
            ok<DetalleSorteoData>(res, 200, 'Lugar movido', 'Guardamos el cambio.', data);
        }
    );

    router.post(
        '/bloques/:bloqueId/lugares',
        validate({ params: bloqueParamsSchema, body: agregarLugaresBodySchema }),
        async (req, res) => {
            const { detalle, total } = await agregarLugares(req.params.bloqueId, req.body);
            ok<DetalleSorteoData>(
                res,
                200,
                'Premios agregados',
                `Agregamos ${total} premios al bloque.`,
                detalle
            );
        }
    );

    router.delete('/lugares/:lugarId', validate({ params: lugarParamsSchema }), async (req, res) => {
        const data = await eliminarLugar(req.params.lugarId);
        ok<DetalleSorteoData>(res, 200, 'Lugar eliminado', 'Bajamos la cantidad del premio.', data);
    });

    /* ------------------------------- Sorteo (fase 3) ------------------------------- */

    router.put(
        '/bloques/:bloqueId/modo',
        validate({ params: bloqueParamsSchema, body: modoBodySchema }),
        async (req, res) => {
            const data = await cambiarModo(req.params.bloqueId, req.body.modo);
            ok<DetalleSorteoData>(res, 200, 'Bloque actualizado', 'Guardamos el cambio.', data);
        }
    );

    router.post('/bloques/:bloqueId/sortear', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await sortearBloque(req.params.bloqueId);
        const done = data.terminado !== false;
        const several = data.ganadores.length > 1;
        const title = done ? 'Bloque sorteado' : several ? 'Premios sorteados' : 'Premio sorteado';
        const message = done
            ? `Sorteamos el bloque ${data.bloque.numero}.`
            : several
              ? `Sorteamos ${data.ganadores.length} premios del bloque ${data.bloque.numero}.`
              : `Sorteamos un premio del bloque ${data.bloque.numero}.`;
        ok<SortearData>(res, 200, title, message, data);
    });

    router.get('/sorteos/:sorteoId/tombola', validate({ params: sorteoParamsSchema }), async (req, res) => {
        ok<TombolaData>(res, 200, 'Tómbola', 'Datos de la tómbola.', await datosDeTombola(req.params.sorteoId));
    });

    /* ------------------------------- Resultados y repetir sorteo (fase 4) ------------------------------- */

    router.post('/bloques/:bloqueId/anular', validate({ params: bloqueParamsSchema }), async (req, res) => {
        const data = await anularSorteo(req.params.bloqueId);
        ok<AnularData>(res, 200, 'Sorteo anulado', `Anulamos el sorteo del bloque ${data.bloque.numero}.`, data);
    });

    router.get('/sorteos/:sorteoId/resultados', validate({ params: sorteoParamsSchema }), async (req, res) => {
        ok<ResultadosData>(res, 200, 'Resultados', 'Resultados del sorteo.', await resultadosDeSorteo(req.params.sorteoId));
    });

    router.get('/sorteos/:sorteoId/resultados.csv', validate({ params: sorteoParamsSchema }), async (req, res) => {
        const { filename, csv } = await resultadosCsv(req.params.sorteoId);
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
        ok<GanadoresEventoData>(res, 200, 'Ganadores del evento', 'Ganadores de todos los sorteos del evento.', data);
    });

    return router;
}
