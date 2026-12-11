import { reencodeJpeg } from '../../shared/images/process.js';

export { MAX_INPUT_PIXELS, UnsupportedImageError } from '../../shared/images/process.js';
export const MAX_IMAGE_SIDE = 2560;
export const MAX_THUMB_SIDE = 640;

export type ProcessedImage = {
    image: Buffer;
    thumb: Buffer;
    width: number;
    height: number;
};

/**
 * Vuelve a codificar la foto (ver `reencodeJpeg`): lado mayor de 2560 px, JPEG calidad 85.
 * La miniatura sale de la imagen ya procesada: lado mayor de 640 px, JPEG calidad 75.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedImage> {
    const main = await reencodeJpeg(input, { maxSide: MAX_IMAGE_SIDE, quality: 85 });
    const thumb = await reencodeJpeg(main.data, { maxSide: MAX_THUMB_SIDE, quality: 75 });
    return { image: main.data, thumb: thumb.data, width: main.width, height: main.height };
}
