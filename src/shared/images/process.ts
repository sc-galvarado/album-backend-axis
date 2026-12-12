import sharp from 'sharp';

/** Tope de megapíxeles de entrada: una imagen gigante comprimida no tiene que tumbar el servidor. */
export const MAX_INPUT_PIXELS = 60_000_000;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

/** El archivo no es una foto JPEG, PNG o WebP legible. */
export class UnsupportedImageError extends Error {
    constructor(cause?: unknown) {
        super('Formato de imagen no soportado', { cause });
    }
}

export type ReencodedImage = { data: Buffer; width: number; height: number };

/**
 * Detecta el formato por el contenido (JPEG, PNG o WebP) y vuelve a codificar: orientación EXIF aplicada, lado mayor
 * de `maxSide` px (sin agrandar), JPEG con la `quality` dada, fondo blanco si había transparencia y **sin metadatos**
 * (sharp no los copia). Lo usan Fotos y Sorteos.
 */
export async function reencodeJpeg(input: Buffer, options: { maxSide: number; quality: number }): Promise<ReencodedImage> {
    try {
        const metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
        if (metadata.format === undefined || !ACCEPTED_FORMATS.has(metadata.format)) {
            throw new UnsupportedImageError();
        }
        const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
            .rotate()
            .flatten({ background: '#ffffff' })
            .resize({ width: options.maxSide, height: options.maxSide, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: options.quality })
            .toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height };
    } catch (error) {
        throw error instanceof UnsupportedImageError ? error : new UnsupportedImageError(error);
    }
}
