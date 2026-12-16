# Objetivo
En la tómbola, los bloques se sortean **en orden**. No se puede adelantar a un bloque que no está en turno. Hacia atrás solo se ven los bloques ya sorteados.

# Contexto
- Leé `docs/project-context.md` (funcionalidad 16: "Los bloques se sortean en orden" y "Aviso del bloque en turno").
- Es la **feature 6, fase 3**. La fase 2 (botón Subir) está verificada **sin commit** en tu repo: no la toques ni la mezcles. Trabajá encima, porque el líder commitea las dos fases por separado.
- El backend agrega un 409 `Todavía no es su turno` en `POST /api/bloques/:bloqueId/sortear` y corrige `siguiente` para que saltee los bloques vacíos. Esperá su `CONTRATO Bloques en orden` y respondé `OK` o `CAMBIO`.
- **Decisión del usuario (2026-12-16):** hoy con `↓` se puede ir al Bloque 5 y sortearlo sin haber sorteado el 1. Los bloques se sortean en orden, se quita avanzar entre bloques, y hacia atrás solo se ven los que ya tienen ganadores. El backend también lo exige.

# Tareas
1. **El bloque en turno** (en `src/features/raffles/draw-screen.ts`):
   - Lo calcula el frontend: el primer bloque `pendiente` con al menos un premio, en el orden de `data.bloques`. Uno 1 a 1 o 5 a 5 a medias sigue pendiente, así que sigue en turno. Coincide con `siguiente: true` de la API, que usa la misma regla.
   - Una función lo devuelve. `initialSelection`, `nextPendingId` y el paso automático al terminar un bloque usan esa función, y no "el primer pendiente".
2. **Navegación en la tómbola** (`draw-screen.tsx`):
   - **Al abrir:** queda elegido el bloque en turno. Si no hay, el último bloque sorteado.
   - **`↑`:** va al bloque sorteado anterior. Se saltean los bloques sin ganadores. No pasa del primero.
   - **`↓`:** va al bloque sorteado siguiente y, como mucho, llega al bloque en turno. **Nunca a un pendiente que no esté en turno.**
   - **Lo que no se ve:** los bloques pendientes que vienen después del bloque en turno no se pueden elegir. Revisá también el `?bloque=` de la URL, si existe, y cualquier otro camino para elegir un bloque.
   - **El texto de ayuda** `↑ ↓ cambian de bloque`:
     - Con bloques sorteados antes: `↑ ↓ ver bloques sorteados`.
     - Sin bloques sorteados: no se muestra.
   - **En un bloque sorteado** (mirando hacia atrás): SORTEAR deshabilitado, con el motivo `Este bloque ya se sorteó · ↓ vuelve al Bloque N`, donde N es el bloque en turno. Si no hay bloque en turno, solo `Este bloque ya se sorteó`. `Espacio` no hace nada ahí.
   - **Cuando no queda ningún bloque en turno,** el botón queda deshabilitado con `Ya se sortearon todos los bloques`.
3. **Aviso `Bloque N en turno`:**
   - Sigue apareciendo al pasar solo al bloque en turno después de terminar uno.
   - Sigue apareciendo al primer SORTEAR del bloque en turno si no se anunció, como pasa al abrir la tómbola o al recargar.
   - **Volver con `↓` desde un bloque sorteado** al bloque en turno ya anunciado no lo abre otra vez.
   - Se quita el caso "uno elegido con `↑`/`↓`", porque ya no se puede elegir otro pendiente.
4. **El 409 `Todavía no es su turno`** (pantalla vieja o dos pestañas): el aviso del escenario muestra el título y el mensaje de la API, la pantalla se recarga (`onReload`) y queda elegido el bloque en turno.
5. **MSW:** el handler de sortear responde ese 409 con la misma regla, y `siguiente` en los mocks saltea los bloques vacíos.

# Restricciones
- Los colores salen de los tokens del tema, sin hex en componentes. Nada de texto blanco sobre amarillo ni sobre azul acento.
- Nada de `any`.
- **Tests:**
  - Al abrir con los bloques 1 y 2 sorteados y el 3 en turno, queda elegido el 3.
  - `↓` desde el bloque en turno no se mueve: no se llega al 4.
  - `↑` va al 2 y al 1, con SORTEAR deshabilitado y el motivo `↓ vuelve al Bloque 3`, y `↓` vuelve al 3.
  - `↑` saltea un bloque sorteado vacío o sin ganadores.
  - Sin bloques sorteados no se ve la ayuda de `↑ ↓`.
  - Volver al bloque en turno ya anunciado no repite el aviso.
  - Un 409 `Todavía no es su turno` muestra el aviso y recarga.
  - Con todo sorteado, el motivo es `Ya se sortearon todos los bloques`.
  - Siguen pasando los tests de la fase 1: aviso, premios ocultos y teclado.
- Ajustá los e2e de la tómbola si hace falta, pero **no los corras** (están pausados).
- Antes de LISTO: `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm build`.
