# Objetivo
Bloques **5 a 5** y **Dividir automáticamente en cascada** en el frontend:
- **en el panel:** un selector de **modo** (Completo, 1 a 1 y 5 a 5) reemplaza al switch "Sorteo 1 a 1";
- **en "Dividir automáticamente":** se arman escalones de tamaño y modo;
- **en la tómbola:** un bloque 5 a 5 se sortea con **cinco filas de rodillos** que giran juntas;
- **Importar premios:** la carga inicial de un sorteo sin premios, desde un Excel con una hoja por bloque;
- **Los que más fotos subieron:** el top 10 del evento en la moderación de fotos.

# Contexto
- Leé:
  - `docs/project-context.md`: "Dominio > Sorteos > Bloque", la funcionalidad 12 ("Importar los premios"), la 14 ("Dividir automáticamente, en cascada"), la 15 ("Bloque 1 a 1" y "Bloque 5 a 5") y la 16 (tómbola);
  - `docs/frontend-arquitectura.md`;
  - `docs/prompts/equipo-fullstack.md`;
  - la spec del backend `docs/prompts/feature-5-fase-5-cinco-a-cinco.md`;
  - las "Reglas que no se discuten" del `CLAUDE.md`.
- **El prototipo** del juego es `docs/design/juegos-5a5/rodillos.html`, en el repo del backend. Abrilo en el navegador: el layout, los tiempos y la secuencia salen de ahí. Los datos y el código son de prototipo: no se copia el JS.
- **El prototipo** de "Dividir automáticamente" en cascada y del selector de modo es `docs/design/dividir-cascada.html`, en el mismo repo. De ahí salen el layout de los escalones, la vista previa y la tarjeta del bloque. Se arma con los componentes shadcn del proyecto.
- Es la **feature 5, fase 5**. Empieza con la fase 4 ya cerrada en `dev`. Ya está el 1 a 1 de la fase 1: el switch, el rodillo de dígitos (`one-by-one-stage.tsx`, `DigitReels`) y el bloque a medias.
- **Decisiones del usuario (2026-12-15):**
  - El 5 a 5 es fijo: siempre de a 5.
  - Cada tirada saca 5 ganadores para los 5 premios siguientes del bloque, repartidos al azar. La última tirada puede ser más corta.
  - El juego elegido son los **5 rodillos juntos**.
  - **Los premios no se muestran antes:** aparecen recién cuando sale cada ganador.
  - Dividir automáticamente es una cascada de escalones.
  - **Importar premios:** es la carga inicial de un sorteo sin premios. Cada hoja del Excel es un bloque y tiene las columnas **Cantidad** y **Descripción**. Los bloques entran en modo Completo y después se reconfiguran en el panel.
- El contrato lo manda backend con `CONTRATO cinco-a-cinco`. Hasta que llegue, usá su spec. Los cambios de la API son:
  - `bloque.modo` reemplaza a `unoAUno`;
  - `PUT /api/bloques/:id/modo` reemplaza a `/uno-a-uno`;
  - en la tómbola, `siguienteTirada` en cada bloque;
  - en un 5 a 5, `sortear` devuelve hasta 5 ganadores, con `terminado` y `restantes`;
  - `dividir` recibe `{ escalones, sobrantes }`;
  - `POST /api/sorteos/:id/premios/importar` (`CONTRATO importar-premios`);
  - `GET /api/eventos/:id/fotos/ranking` (`CONTRATO ranking-fotos`).

# Tareas
1. **Capas:** esquemas zod, tipos, service, la mutación `modo` (reemplaza a `uno-a-uno`), la de `dividir` y los mocks MSW. Quitá lo que queda sin uso de `unoAUno`.
2. **Selector de modo en el panel:**
   - **El selector:** en la tarjeta de cada bloque, un control segmentado con label (Completo · 1 a 1 · 5 a 5), con 44 px de área táctil. Se deshabilita en los mismos casos que el switch de hoy (bloque con ganadores o sorteo cerrado), con su explicación.
   - **Marca del bloque:** `1 a 1` o `5 a 5`, discreta. El completo no lleva marca.
   - **Bloque a medias:** un 5 a 5 con ganadores muestra `En curso · 5 de 12`, igual que el 1 a 1.
3. **Dividir automáticamente en cascada** (`split-bar.tsx` y su diálogo):
   - **Escalones:** una lista en orden. Cada fila es "Bloques de [tamaño] · [modo]", con la cantidad de bloques que salen de ese escalón al costado.
     - "Agregar escalón" suma uno, hasta 5.
     - Cada fila se quita con ✕, siempre que quede al menos una.
   - **Sobrantes:** una fila fija para elegir su modo, con lo que queda ("1 bloque de 2" o "Ninguno").
   - **Por defecto:** un escalón `10 · Completo` y sobrantes `Completo`, que es lo de hoy.
   - **Vista previa:** se calcula en el cliente con los lugares que se van a repartir, con el mismo algoritmo que el backend (ver su spec). Ejemplo: "Salen 7 bloques: 5 de 10 (Completo), 1 de 5 (5 a 5), 1 de 2 (1 a 1)". **La fuente de verdad sigue siendo la respuesta del backend.**
   - **Confirmación:** la de hoy, cuando ya hay bloques pendientes.
   - **Validación:** tamaño entero de 1 a 100, con el mensaje de siempre.
   - **En el celular:** las filas se apilan.
4. **Tómbola con un bloque 5 a 5:**
   - **Al centro**, en lugar del bombo:
     - **Las filas:** `cantidad` filas de rodillos, una por ganador de la tirada. Cada fila tiene los rodillos de dígitos (la cantidad de dígitos de `boletoMaximo`, como el 1 a 1; reusá `DigitReels` o extraé de ahí lo que sirva) y, a la derecha, el lugar donde aparecen el nombre y el premio. En la última tirada corta hay menos filas.
     - **Arriba:** `Tirada 2 de 3`. **No se muestran los premios antes de sortear:** ni la lista del bloque ni el premio de cada fila. El resumen del bloque dice `Sorteo 5 a 5 · 12 premios, de a 5`, sin nombres de premios.
   - **El botón:** `SORTEAR 5` o, en una tirada corta, `SORTEAR 2`. Responde a `Espacio`.
   - **La animación:**
     - El POST se hace **antes** de animar.
     - Las filas giran juntas unos 3 s.
     - Después frenan **de arriba a abajo**, cada una con sus dígitos de izquierda a derecha, y quedan en el boleto de su ganador. Las filas van en el orden de `orden`.
     - La tirada de 5 tarda entre 10 y 14 s en total. Usá los tiempos del prototipo como punto de partida y ponelos en `draw-timing.ts`.
   - **Al frenar cada fila:**
     - en la fila aparecen el **nombre y el premio**, con confeti;
     - el ganador se suma a la lista de la derecha (nombre y premio, sin boleto, como siempre);
     - la lista aparece con el primer ganador revelado.
   - **Siguiente tirada:** con la tirada terminada, el siguiente `Espacio` limpia las filas y sortea la tirada siguiente. Al terminar el bloque queda `Sorteado` y pasa al siguiente pendiente, como hoy.
   - **Errores y recarga:**
     - Con un `409` "Faltan participantes", se muestra el aviso.
     - Si la respuesta se pierde, recargá `tombola` y mostrá lo guardado, sin reintentar el POST.
   - **Reduced-motion:** sin giro ni confeti; las filas aparecen frenadas una tras otra.
   - **El resto no cambia:** `↑`/`↓` y "Volver a sortear el bloque", que también anula un 5 a 5 a medias.
   - **Pantallas:** 1920×1080 escalada. Por debajo de 900 px, layout apilado con filas y rodillos más chicos; las 5 filas tienen que entrar sin scroll en 390×844.
   - **Azar:** el azar es del backend. `Math.random` solo mueve los dígitos de relleno del giro.
   - **Estilo:** tokens UNO. Dígitos en azul UNO sobre blanco, borde azul acento mientras gira y amarillo al frenar. En la fila revelada, si el fondo es amarillo, el texto va en azul UNO. **Nunca texto blanco sobre amarillo ni sobre azul acento.**
   - **Los otros modos:** los bloques completos siguen con el bombo y los 1 a 1 con su rodillo, sin cambios.
5. **Resultados:** un 5 a 5 a medias muestra `En curso · n de N`, como el 1 a 1.
6. **Importar premios** (en la página del sorteo, donde está el inventario):
   - **El botón:** **Importar premios desde Excel**, visible solo con el sorteo editable (no `cerrado`) y **sin premios**. Con premios no aparece: el estado vacío del inventario es el lugar natural.
   - **El diálogo:**
     - Explica el formato en una línea y con un ejemplo chico: "Cada hoja es un bloque, con las columnas Cantidad y Descripción".
     - Elige un `.xlsx` (con premios por hoja no se acepta `.csv`).
   - **La lectura, en el navegador:**
     - Sale en un archivo nuevo `src/lib/prizes-file.ts`, que reusa de `participants-file.ts` lo que sirva (`normalizeHeader`, la búsqueda de los encabezados en las primeras 20 filas, los topes y los mensajes de archivo). Si hace falta, extraé lo común a un módulo compartido sin cambiar el comportamiento del import de participantes.
     - Lee **todas las hojas** con `read-excel-file`, que ya está en el proyecto.
     - En cada hoja busca los encabezados `Cantidad` y `Descripción` (sin tildes ni mayúsculas) y arma las filas crudas `{ fila, cantidad, descripcion }`.
     - Una hoja sin esos encabezados se manda sin filas, así el backend la saltea con aviso. Si ninguna hoja los tiene: `El archivo tiene que tener las columnas Cantidad y Descripción.`
   - **Vista previa antes de importar:** "N hojas → N bloques, M premios", con una lista chica de cada hoja (nombre y unidades). Botón **Importar**.
   - **Errores:** con el `400` de `data.errores`, una lista legible en el diálogo ("Hoja *Bloque 3*, fila 7: Cantidad tiene que ser un entero de 1 a 500"), con scroll. Con el `409`, el toast de siempre.
   - **Al importar:** reemplazá el detalle en la caché, cerrá el diálogo y mostrá el toast con el mensaje del backend y los `warnings`. Los bloques aparecen en el panel listos para reconfigurar.
   - **En el celular:** el diálogo ocupa la pantalla y se lee bien en 390 px.
7. **Los que más fotos subieron** (moderación, `/admin/eventos/$id/fotos`):
   - **El recuadro:** "Los que más fotos subieron", con el top 10. Cada fila muestra la posición, el nombre, el boleto (#047) y las fotos visibles; si tiene ocultas, al lado y discreto: "+2 ocultas".
   - **Dónde va:** arriba de la grilla en escritorio, y plegable en el celular (cerrado por defecto).
   - **Estados:** Skeleton mientras carga. Sin fotos: "Todavía nadie subió fotos". El error, con el toast de siempre.
   - **Tiempo real:** se vuelve a pedir con los eventos SSE de la moderación que ya existen (foto nueva, oculta, visible o eliminada), con un debounce corto para no pedirlo en cada foto.
   - **Estilo:** tokens UNO. El primer puesto puede ir resaltado con el amarillo, pero con el texto en azul UNO, **nunca en blanco**.
8. **Pruebas de componente:**
   - el selector de modo, incluido cuándo se deshabilita;
   - la cascada: la vista previa de los tres ejemplos de la spec del backend, agregar y quitar escalones, la validación y el body que se manda;
   - una tirada 5 a 5, con timers falsos: el POST antes de animar, las filas que frenan de arriba a abajo en los boletos correctos y el nombre con el premio recién al frenar;
   - que no se ve ningún premio antes de sortear;
   - la tirada corta, con 2 filas y `SORTEAR 2`;
   - el `409` sin elegibles suficientes;
   - la recarga sin reintentar;
   - reduced-motion;
   - que el completo sigue con el bombo y el 1 a 1 con su rodillo;
   - **Ranking de fotos:**
     - las filas con "+N ocultas";
     - el estado vacío;
     - que se vuelve a pedir con un evento SSE.
   - **Importar premios:**
     - la lectura de un libro con varias hojas, con los encabezados en otra fila y una hoja sin encabezados (en `prizes-file.ts`, con un `.xlsx` de prueba armado en el test);
     - la vista previa;
     - el body que se manda;
     - la lista de errores del `400`;
     - que el botón no aparece con premios.

# Restricciones
- Colores solo de tokens UNO. Logo oficial. Nada de `any`. Sin dependencias nuevas: los rodillos son CSS o canvas propio.
- **No hagas commits ni push. No corras `pnpm test:e2e`. No toques los servidores de desarrollo** (3000 y 5173). En la integración, borrá solo los datos que crees vos.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración contra la API real.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
