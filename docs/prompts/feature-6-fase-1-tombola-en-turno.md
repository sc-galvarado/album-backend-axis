# Objetivo
Retirar **"Volver a sortear el bloque"** del backend: el endpoint `POST /api/bloques/:bloqueId/anular`, su lógica y sus pruebas. Un bloque sorteado queda firme.

# Contexto
- Leé `docs/project-context.md` (funcionalidad 15, "Sin volver a sortear", y la regla 4 de los criterios) y `docs/prompts/equipo-fullstack.md`.
- Es la **feature 6, fase 1**. Todo lo anterior está en producción, con los sorteos reales de la cena.
- **Decisiones del usuario (2026-12-16):**
  - Se quita la funcionalidad de volver a sortear, en todos lados.
  - El resto de la fase es del frontend: la tómbola deja de mostrar los premios antes de su ganador y suma un aviso `Bloque N en turno`. **El backend no cambia nada más:** la respuesta de la tómbola sigue igual (incluido `premios` de cada bloque y `siguientePremio`).

# Tareas
1. **Quitar `POST /api/bloques/:bloqueId/anular`:**
   - La ruta, el servicio, las consultas del repositorio que solo usa esa ruta, el validador y `anularDataSchema`.
   - Sin la ruta, el pedido responde el 404 de ruta inexistente de siempre. No hace falta un aviso especial.
   - No toques el sorteo (`sortear`), los bloqueos ni las reglas de los ganadores.
   - Si algún helper quedó sin uso, se borra. Si lo usa otra cosa, queda.
2. **Pruebas:**
   - Borrá los casos de `anular` en `tests/resultados.test.ts`, `tests/uno-a-uno.test.ts` y `tests/cinco-a-cinco.test.ts`. Si un caso usaba `anular` solo para preparar otra cosa, reescribí esa preparación sin `anular`.
   - Agregá una prueba: `POST /api/bloques/:id/anular` con la sesión del Admin responde 404 y el bloque sigue `sorteado` con sus ganadores.
3. **Contrato (`docs/api/contratos.md`):**
   - Mandá `CAMBIO DE CONTRATO Volver a sortear: se retira POST /api/bloques/:bloqueId/anular` al frontend y esperá su `OK`.
   - Agregá la sección **"Feature 6, fase 1: sin volver a sortear"**, que diga que el endpoint se retira y que un bloque sorteado queda firme.
   - En la sección vieja, marcá el endpoint, su schema y sus errores como **retirados en la feature 6, fase 1**, sin borrarlos.

# Restricciones
- Nada de `any`. Nada de `process.env` fuera de `src/config/env.ts`. Un módulo solo importa de `core`.
- Sin migraciones: no cambia la base.
- No corras los e2e (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
