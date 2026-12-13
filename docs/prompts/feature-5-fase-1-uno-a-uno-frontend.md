# Objetivo
Bloques **1 a 1** en el frontend:
- el switch **"Sorteo 1 a 1"** en cada bloque del panel;
- en la tómbola, un bloque 1 a 1 se sortea **de a un premio** con un **rodillo de dígitos** del boleto, tipo tragamonedas.

# Contexto
- Leé:
  - `docs/project-context.md`: "Dominio > Sorteos > Bloque" y la funcionalidad 15, en "Bloque 1 a 1";
  - `docs/frontend-arquitectura.md`;
  - `docs/prompts/equipo-fullstack.md`;
  - la spec del backend `docs/prompts/feature-5-fase-1-uno-a-uno.md`;
  - las "Reglas que no se discuten" del `CLAUDE.md`.
- Es la **feature 5, fase 1 de 1**. En `dev` ya está toda la feature 4:
  - el panel `/admin/sorteos/$id/bloques`;
  - la tómbola `/tombola/$sorteoId`, con el bombo, la revelación de a uno con confeti y "Volver a sortear el bloque";
  - Resultados y Participantes.
- **Decisiones del usuario (2026-12-13):**
  - En un bloque 1 a 1, cada "Sortear" saca un ganador para el siguiente premio del bloque, en el orden en que se ve.
  - La animación es un **rodillo de dígitos**.
- El contrato lo manda backend con `CONTRATO uno-a-uno`. Hasta que llegue, usá su spec. Los cambios de la API son:
  - `bloque.unoAUno`;
  - `PUT /api/bloques/:id/uno-a-uno`;
  - en la tómbola, `siguientePremio` en cada bloque;
  - en un bloque 1 a 1, `sortear` devuelve un solo ganador con `terminado` y `restantes`;
  - en resultados, `completo` en cada bloque.
- **Tu árbol tiene un cambio sin commitear que no es de esta fase:** `Esc` sale de la presentación (`presentation-stage.tsx` y su prueba). Dejalo como está y no lo mezcles.

# Tareas
1. **Capas:** esquemas zod, tipos, service, la mutación `uno-a-uno` (reemplaza el detalle en la caché) y los mocks MSW.
2. **Panel del sorteo:**
   - **El switch:** en la tarjeta de cada bloque va un switch **"Sorteo 1 a 1"** (shadcn `Switch`, con su label, 44 px de área táctil).
   - **Cuándo se deshabilita:** si el bloque tiene ganadores o si el sorteo está cerrado, con la explicación correspondiente.
   - **Bloque 1 a 1:** muestra una marca discreta `1 a 1`.
   - **Bloque a medias:** un 1 a 1 con algunos ganadores muestra `En curso · 2 de 5` y queda bloqueado como uno sorteado. Mantiene "Volver a sortear el bloque".
3. **Tómbola con un bloque 1 a 1:**
   - **Al centro:** en lugar del bombo, el **siguiente premio** (`Premio 3 de 5`, con nombre y foto) y el **rodillo**: un rodillo por dígito del boleto, con la cantidad de dígitos del boleto más alto, así #047 son 3 rodillos.
   - **El botón:** dice **SORTEAR PREMIO** y responde a `Espacio`.
   - **El giro:**
     - El POST se hace **antes** de animar.
     - Los rodillos giran juntos y **frenan de izquierda a derecha**, en unos **4 segundos** en total.
     - Cada rodillo frena en el dígito del boleto ganador.
   - **Al frenar el último:** se revelan el **nombre y el premio**, con confeti, y el ganador se suma a la lista de la derecha. No hay pantalla aparte de revelación de a uno: el rodillo ya revela.
   - **Tirada siguiente:** el siguiente `Espacio` sortea el premio siguiente. Al terminar el bloque queda `Sorteado`.
   - **Errores y recarga:**
     - Con un `409` "No quedan participantes elegibles", se muestra el aviso.
     - Si la respuesta se pierde, recargá `tombola` y mostrá lo guardado, sin reintentar el POST.
   - **Reduced-motion:** sin giro; los dígitos aparecen directamente.
   - **El resto no cambia:** la lista de bloques con `↑`/`↓` y "Volver a sortear el bloque", que también anula un 1 a 1 a medias.
   - **Pantallas:** 1920×1080 escalada, y layout apilado por debajo de 900 px.
   - **Azar:** el azar es del backend. `Math.random` solo puede mover los dígitos de relleno del giro.
   - **Estilo:** el rodillo se arma con tokens UNO, con los números en azul UNO sobre blanco o en blanco sobre azul UNO. **Nunca texto blanco sobre amarillo.** Los bloques normales siguen con el bombo, sin cambios.
4. **Resultados:** un bloque con `completo: false` muestra `En curso · n de N` en su tarjeta.
5. **Pruebas de componente:**
   - el switch, incluido cuándo se deshabilita;
   - una tirada 1 a 1: POST y después la animación, con timers falsos;
   - el rodillo frena en los dígitos del boleto;
   - el `409` sin elegibles;
   - la recarga sin reintentar;
   - el último premio deja el bloque `Sorteado`;
   - el bloque a medias en el panel y en resultados;
   - reduced-motion;
   - y que los bloques normales siguen con el bombo.

# Restricciones
- Colores solo de tokens UNO. Logo oficial. Nada de `any`. Sin dependencias nuevas: el rodillo es CSS o canvas propio.
- **No hagas commits ni push. No corras `pnpm test:e2e`. No toques los servidores de desarrollo** (3000 y 5173 ya corren). En la integración, borrá solo los datos que crees vos.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build` en verde. Integración contra la API real.

# Entregable final (OBLIGATORIO)
Al finalizar, devolveme un resumen en markdown con:
1. Qué desarrollaste (resumen ejecutivo)
2. Archivos creados/modificados (lista completa)
3. Reglas y decisiones técnicas que implementaste
4. Dependencias agregadas o side effects
5. Qué falta o quedó pendiente (si aplica)

Este resumen lo voy a pasar a otra instancia para continuar.
