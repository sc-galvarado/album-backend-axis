# Objetivo
La identidad pasa a ser **texto libre, sin máscara**, en el backend.

# Contexto
- Leé `docs/project-context.md`, "Dominio > Persona (contacto)". Leé también `docs/prompts/equipo-fullstack.md`.
- Es la **feature 5, fase 2**. La feature 4 y la fase 1 de la feature 5 ya están en producción, con datos reales: la migración no puede perder ni duplicar personas.
- **Decisión del usuario (2026-12-14):** hay identidades con otros formatos, como `01-2507-2005-00044`, y el formato `0000-0000-00000` ya no se exige.

# Reglas
- Acepta **letras, dígitos y guiones**, de 1 a 30 caracteres.
- Se guarda **tal como se escribió**: sin espacios al principio ni al final y en mayúsculas.
- **La unicidad se compara sin guiones ni espacios.** `0801199704643` y `0801-1997-04643` son la misma persona. El registro, la importación y el alta manual reutilizan a la persona existente con esa comparación.
- El mensaje de error queda en `Escribí una identidad válida.`, sin el formato.

# Tareas
1. **Migración `0014`:**
   - Agregá en la tabla de contactos una columna normalizada, por ejemplo `identidad_key`: la identidad sin guiones ni espacios y en mayúsculas.
   - Cargala para los datos existentes, cambiá la unicidad a esa columna y sacá el índice único viejo.
   - Aplicala a `album_dev` **sin borrar datos**. Antes, verificá que no haya dos contactos con la misma clave.
2. **Validadores:** sacá los regex `\d{4}-\d{4}-\d{5}` del body y de las respuestas, y usá un `identidadSchema` único con las reglas de arriba.
3. **Normalización:** reemplazá la función que pone los guiones 4-4-5 por la que guarda lo escrito y calcula la clave.
4. **Búsquedas:** donde se busca por identidad (pasar lista, participantes), buscá también por la clave, así encuentra con o sin guiones.
5. **Importación (Excel o CSV):** acepta cualquier identidad que cumpla las reglas. Si la celda viene como número, conservá el texto tal cual: sin notación científica y sin perder ceros a la izquierda cuando el archivo los trae como texto.
6. Actualizá `docs/api/contratos.md`: el formato de `identidad` y el mensaje de error.

# Restricciones
- Nada de `any` ni de `process.env` fuera de `src/config/env.ts`. Los módulos importan solo de `core`.
- No borres datos de `album_dev` que no hayas creado vos.
- Tests: registro con `01-2507-2005-00044`; misma persona con y sin guiones (registro, alta manual e importación); rechazos por caracteres inválidos y por más de 30 caracteres; búsqueda con y sin guiones.
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`. No corras los e2e.
