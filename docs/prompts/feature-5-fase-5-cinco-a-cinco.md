# Objetivo
Cuatro cambios en el backend:
- El bloque pasa de un switch 1 a 1 a un **modo**: Completo, 1 a 1 o **5 a 5**. Un bloque 5 a 5 se sortea de a 5 premios por tirada.
- **Dividir automáticamente** arma los bloques **en cascada**, con escalones de tamaño y modo.
- **Importar premios:** la carga inicial de un sorteo sin premios, desde un Excel con una hoja por bloque.
- **Los que más fotos subieron:** el top 10 de un evento, para la moderación del Admin.

# Contexto
- Leé `docs/project-context.md`:
  - "Dominio > Sorteos > Bloque";
  - la funcionalidad 9, en "Los que más fotos subieron";
  - la funcionalidad 12, en "Importar los premios";
  - la funcionalidad 14, en "Dividir automáticamente, en cascada";
  - la funcionalidad 15, en "Bloque 1 a 1" y "Bloque 5 a 5".

  Leé también `docs/prompts/equipo-fullstack.md` y, en `docs/api/contratos.md`, las secciones "Feature 5, fase 1" y "Feature 5, fase 4".
- Es la **feature 5, fase 5**. Empieza con la fase 4 (registro con identidad y Agregar premios) ya cerrada en `dev`. Las fases 1 a 3 están en **producción, con datos reales**: hay bloques con `one_by_one = true` que tienen que seguir siendo 1 a 1.
- **Decisiones del usuario (2026-12-15):**
  - **5 a 5 fijo:** el modo es siempre de a 5, el Admin no elige otra cantidad.
  - **Qué saca cada tirada:** toma los **5 lugares siguientes sin ganador** del bloque, en el orden del inventario, y **reparte esos 5 premios al azar** entre los 5 ganadores.
  - **Bloque que no es múltiplo de 5:** la última tirada es más corta (12 premios = 5, 5 y 2).
  - **La tómbola no muestra los premios antes de la tirada.** Los premios aparecen recién con cada ganador. Por eso la tómbola no adelanta qué premios salen.
  - **Dividir en cascada:** el Admin arma escalones en orden (tamaño y modo) y elige el modo de los sobrantes. Cada escalón se llena con todos los bloques completos que alcancen; lo que queda forma un último bloque con el modo de los sobrantes. Ejemplo: 57 premios con `10 · completo`, `5 · cinco-a-cinco` y sobrantes `uno-a-uno` → 5 bloques de 10, 1 de 5 y 1 de 2.
  - **Importar premios:** es para la carga inicial de un sorteo que todavía no tiene premios. Cada hoja del Excel es un bloque, en el orden de las hojas, con las columnas **Cantidad** y **Descripción**. Los bloques importados entran en modo Completo; después el Admin los reconfigura en el panel.

# Tareas
1. **Migración `0015`:**
   - Agregá `raffle_blocks.draw_mode text not null default 'completo'`, con un `check` en (`completo`, `uno_a_uno`, `cinco_a_cinco`).
   - Pasá a `uno_a_uno` los bloques con `one_by_one = true`.
   - Después borrá `one_by_one`.
   - Aplicala a `album_dev` sin borrar datos. Probala sobre una copia con bloques 1 a 1, incluido uno a medias.
2. **El modo en la API:**
   - `bloque.modo: 'completo' | 'uno-a-uno' | 'cinco-a-cinco'` **reemplaza** a `unoAUno` en el detalle del sorteo y en la tómbola.
   - `PUT /api/bloques/:bloqueId/modo`, con body `{ modo }`, **reemplaza** a `PUT /api/bloques/:bloqueId/uno-a-uno`, que se retira. Sigue las mismas reglas:
     - devuelve el `409` de siempre si el sorteo está cerrado;
     - devuelve `409` `El bloque ya empezó a sortearse.` si el bloque tiene ganadores;
     - si todo está bien, devuelve el detalle completo;
     - repetir el mismo modo no cambia nada.
   - Mensaje del body inválido: `Elegí cómo se sortea el bloque.`
3. **Tómbola (`GET /api/sorteos/:sorteoId/tombola`):**
   - `siguientePremio` sigue igual: solo para el 1 a 1.
   - Sumá `siguienteTirada: { numero, total, cantidad }` en cada bloque.
     - **Para un 5 a 5 no terminado:**
       - `numero` es la tirada que sigue (1..`total`);
       - `total` es la cantidad de tiradas, `ceil(lugares / 5)`;
       - `cantidad` es cuántos ganadores saca esa tirada, `min(5, lugares sin ganador)`.
     - **Para cualquier otro bloque:** `null`.
   - **No adelantes qué premios salen.**
4. **`POST /api/bloques/:bloqueId/sortear` con un bloque 5 a 5:**
   - **Transacción:** la misma, con los mismos bloqueos y en el mismo orden (evento, sorteo y bloque).
   - **Qué sortea:**
     - toma los **siguientes `cantidad` lugares sin ganador** del bloque, en el orden del inventario (el mismo orden que usa el 1 a 1);
     - elige `cantidad` elegibles **distintos** con `crypto.randomInt`;
     - **reparte esos lugares al azar** entre ellos, con un Fisher–Yates sobre `crypto.randomInt`.
   - **Orden de los ganadores:** `orden` sigue la numeración del bloque (1, 2, 3…, continúa entre tiradas) y es el orden en que la tómbola los revela.
   - **Errores `409`:** los mismos del sorteo normal (sorteo no `abierto`, bloque `sorteado`, bloque vacío). Además, si hay menos elegibles que `cantidad`: título `Faltan participantes`, mensaje `Hay N premios y solo M participantes elegibles.`, con `data: { premios, elegibles }`. Es el mismo error del sorteo completo, con N = `cantidad`.
   - **Al sortear la última tirada,** el bloque pasa a `sorteado`, con `drawn_at`.
   - **Respuesta:** la misma forma que la tirada 1 a 1, con `ganadores` de `cantidad` elementos, `terminado` y `restantes`.
   - **Bloques completo y 1 a 1:** el comportamiento no cambia.
5. **Bloque a medias, anular y resultados:**
   - Un 5 a 5 con ganadores y lugares sin ganador se comporta igual que un 1 a 1 a medias: queda bloqueado para todas las operaciones de bloques y lugares (también para `POST /api/bloques/:id/lugares`).
   - "Anular" lo devuelve a `pendiente` sin ganadores.
   - En resultados aparece con `completo: false`.
   - Revisá que cada chequeo que hoy mira `oneByOne` pase a mirar el modo, y que los que miran "tiene ganadores" sigan así.
6. **`POST /api/sorteos/:sorteoId/bloques/dividir` en cascada:**
   - **Body:** `{ escalones: [{ tamano, modo }], sobrantes }`.
     - `escalones` tiene de 1 a 5 elementos.
     - `tamano` es un entero de 1 a 100, con el mensaje de siempre.
     - `modo` y `sobrantes` son uno de los tres modos.
   - **El body viejo `{ tamano }` ya no se acepta:** el frontend cambia en esta misma fase.
   - **Qué hace:**
     1. Borra los bloques pendientes **sin ganadores**, como hoy.
     2. Toma los lugares que no están en un bloque con ganadores, en el orden del inventario.
     3. Para cada escalón, en orden, arma bloques de `tamano` con su `modo` **mientras queden al menos `tamano` lugares**.
     4. Si quedan lugares, arma **un** bloque más con ellos y el modo de `sobrantes`.
   - Los bloques nuevos van después de los que tienen ganadores, como hoy.
   - El `409` `No hay premios para repartir` y el mensaje de éxito `Bloques armados` no cambian.
   - **Ejemplos para las pruebas:**
     - 57 con `[10 completo, 5 cinco-a-cinco]` y sobrantes `uno-a-uno` → 10, 10, 10, 10, 10, 5 y 2.
     - 7 con `[10 completo]` y sobrantes `completo` → un bloque de 7.
     - 6 con `[3 uno-a-uno]` y sobrantes `completo` → 3 y 3, sin bloque de sobrantes.
7. **`POST /api/sorteos/:sorteoId/bloques`** (crear bloque vacío): sigue creando un bloque `completo`.
8. **`POST /api/sorteos/:sorteoId/premios/importar`** (Admin):
   - **Cómo llega el archivo:** como en la importación de participantes, el **navegador** lee el Excel y manda las filas crudas. No se sube el archivo.
   - **Body:** `{ archivo, hojas: [{ nombre, filas: [{ fila, cantidad, descripcion }] }] }`.
     - `archivo` y `nombre` de la hoja: texto de 1 a 255.
     - `hojas` tiene de 1 a 200 elementos, en el orden del libro.
     - `filas` tiene de 0 a 2.000 por hoja. Una hoja sin filas es la que el navegador no pudo leer (no tiene los encabezados) y se saltea con aviso. `fila` es el número de fila en la hoja.
     - `cantidad` y `descripcion` llegan **crudos** (`string | number | null`): la validación de cada valor es del backend.
     - Tope total de 20.000 filas.
   - **Validación de cada fila**, en el backend:
     - `cantidad` es un entero de 1 a 500 (acepta `"3"` y `3`, no acepta `3.5`);
     - `descripcion` es el nombre del premio, con las reglas de `nombre` del inventario (2 a 120 caracteres, sin espacios al principio ni al final).
     - Las filas con `cantidad` y `descripcion` vacías se ignoran. Una hoja que queda sin filas se saltea, con un aviso en `warnings`.
   - **Todo o nada:** si alguna fila es inválida, no se crea nada. La respuesta es `400`, título `Revisá el archivo`, con `data.errores: [{ hoja, fila, campo, mensaje }]`, ordenados por hoja y fila, hasta 100. Si no queda ninguna hoja con filas, también es `400`, con mensaje `El archivo no tiene premios.`
   - **Reglas del sorteo:**
     - Sorteo cerrado → el `409` de siempre.
     - Sorteo que ya tiene premios → `409`, título `El sorteo ya tiene premios`, mensaje `La importación es para cargar los premios de un sorteo vacío.`
   - **Qué crea, en una sola transacción:**
     - **El inventario:** un premio por descripción distinta. Se comparan sin mayúsculas, sin tildes y sin espacios repetidos, y el nombre que se guarda es el de la primera aparición. El orden es el de la primera aparición (hoja por hoja, fila por fila), la cantidad es la suma de todas las hojas y la foto queda vacía.
     - **Los bloques:** uno por hoja con filas, en el orden de las hojas, pendientes y en modo `completo`. Cada uno recibe sus unidades de cada premio. Respetá el orden de los lugares dentro del bloque que ya usan el 1 a 1 y el 5 a 5.
     - No quedan lugares "Sin asignar".
   - **La misma descripción dos veces en la misma hoja** se suma en ese bloque.
   - **Respuesta:** `201` con `DetalleSorteoData`, título `Premios importados` y mensaje `Importamos N premios en M bloques.` Si hubo hojas salteadas, con `warnings`.
   - El límite del body JSON tiene que alcanzar para el tope de filas. Si hace falta, subilo **solo en esta ruta**.
9. **`GET /api/eventos/:eventoId/fotos/ranking`** (Admin, módulo `photos`):
   - **Qué devuelve:** el **top 10** de participantes del evento por fotos **visibles**. Las ocultas no suman y las eliminadas no cuentan.
   - **Desempate:** con la misma cantidad, va primero quien llegó antes, es decir, el que tiene la última foto visible más vieja.
   - **`data`:** `{ ranking: [{ posicion, participante: { id, nombre, boleto }, visibles, ocultas }] }`, ordenado.
     - Solo entran participantes con al menos una foto visible.
     - `ocultas` cuenta sus fotos ocultas, que no se eliminaron.
     - Sin fotos visibles, `ranking` es `[]`.
   - **Errores:** evento inexistente → el `404` de siempre. Pide la cookie.
   - **Consulta:** una sola consulta agregada sobre `photos`, sin traer las fotos. Fijate que el índice por `event_participant_id` alcance.
   - **En el contrato:** aclará que la moderación lo vuelve a pedir con los eventos SSE que ya existen. No hace falta un evento nuevo.
10. **Contrato:**
   - Escribí la sección "Feature 5, fase 5: bloques 5 a 5, dividir en cascada e importar premios" en `docs/api/contratos.md`.
   - En la de la fase 1, marcá lo que se reemplaza: `unoAUno` y `PUT /uno-a-uno`.
   - Mandá `CONTRATO cinco-a-cinco`, `CONTRATO importar-premios` y `CONTRATO ranking-fotos` a frontend **antes de implementar**.
11. **Pruebas:**
   - **La migración:** un bloque 1 a 1 de antes queda `uno-a-uno`, incluido uno a medias.
   - **`PUT /modo`:** los `409`, el `400` y que pide la cookie.
   - **El 5 a 5:**
     - **Tiradas:** un bloque de 12 sale en tiradas de 5, 5 y 2, con los lugares en el orden del inventario. Queda `sorteado` con la última.
     - **Reparto:** los premios de una tirada son exactamente los 5 lugares siguientes, en cualquier orden entre los ganadores.
     - **Elegibles:** con 4 elegibles y una tirada de 5 responde `409` `Faltan participantes`, sin cambios a medias.
     - **Dos tiradas en paralelo** del mismo bloque: no se pisan los lugares, no se repiten ganadores y no se pasan del total.
     - **A medias:** queda bloqueado, "anular" lo devuelve a `pendiente` y en resultados aparece con `completo: false`.
     - **Tómbola:** `siguienteTirada` correcto antes, durante y al terminar.
   - **Dividir en cascada:** los tres ejemplos de arriba, los modos de cada bloque, que un bloque con ganadores no se toca y el `400` de un body inválido.
   - **Importar premios:**
     - Tres hojas → tres bloques en orden, con el inventario sumado entre hojas y sin "Sin asignar".
     - La misma descripción con otra mayúscula o con tilde es el mismo premio.
     - Una fila inválida en la tercera hoja → `400` con `{ hoja, fila, campo }`, y no se crea nada.
     - Una hoja vacía se saltea con un aviso.
     - Un sorteo con premios → `409`.
     - Un sorteo cerrado → `409`.
     - Pide la cookie.
     - Después de importar, dividir en cascada y cambiar el modo funcionan sobre lo importado.
   - **Ranking de fotos:**
     - el orden por visibles;
     - las ocultas, que no suman pero se informan;
     - las eliminadas, que no cuentan;
     - el desempate;
     - el tope de 10;
     - un evento sin fotos;
     - que no mezcla eventos;
     - el `404`;
     - que pide la cookie.
   - **Lo que ya existe:** las pruebas de bloques completos y 1 a 1 siguen pasando, adaptadas solo al cambio de `unoAUno` a `modo`.

# Restricciones
- `ApiResponse` / `ApiError`, nada de `any` y ningún `process.env` fuera de `src/config/env.ts`. Sorteos solo importa de `core/index.ts`. El azar solo con `crypto.randomInt`.
- Sin dependencias nuevas. No toques `compose.deploy.yaml` ni los workflows. En `docs/`, solo `docs/api/contratos.md`.
- **Este cambio rompe la compatibilidad** con el frontend que está en producción (`unoAUno`, `/uno-a-uno` y el body de dividir). Los dos repos se publican juntos. Anotalo en el entregable.
- **No hagas commits ni push. No corras e2e. No borres datos de `album_dev`.**
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
