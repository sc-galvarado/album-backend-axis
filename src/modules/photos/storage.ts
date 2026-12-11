export { absolutePath, removeFiles, writeFileAtomic } from '../../shared/images/storage.js';

/** Rutas relativas (con `/`) de la imagen y la miniatura de una foto. */
export function photoPaths(eventId: string, photoId: string): { imagePath: string; thumbPath: string } {
    return { imagePath: `fotos/${eventId}/${photoId}.jpg`, thumbPath: `fotos/${eventId}/${photoId}-mini.jpg` };
}
