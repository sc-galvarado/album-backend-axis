/**
 * La clave de comparación de una identidad: sin guiones ni espacios y en mayúsculas. Es lo mismo que calcula la base
 * en `contacts.identidad_key` (columna generada), así `0801199704643` y `0801-1997-04643` son la misma persona.
 */
export function identidadKey(identidad: string): string {
    return identidad.replaceAll('-', '').replaceAll(' ', '').toUpperCase();
}
